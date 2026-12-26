import { peopleNeeded } from '../approval.js';
import { isBot, isMine, whoAmI } from '../identity.js';
import { hasWriteAccess } from '../permissions.js';
import { fetchPrDiff } from '../prDiff.js';
import { DISPLAY, type HandlerDeps } from './deps.js';

export const APPROVAL_CHECK = `${DISPLAY} approval`;
/** The title that says the answer came from people, and so goes when their approval does. */
const BY_PEOPLE = 'Approved by people';

export interface ApprovalAt {
  owner: string;
  repo: string;
  pullNumber: number;
}

export interface PastReview {
  id: number;
  login?: string;
  state: string;
  sha: string;
}

const field = (v: unknown, name: string): unknown => (typeof v === 'object' && v !== null ? Reflect.get(v, name) : undefined);
const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** Every review of the pull request, oldest first. */
export async function listReviews(deps: HandlerDeps, at: ApprovalAt): Promise<PastReview[]> {
  const route = 'GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews';
  const params = { owner: at.owner, repo: at.repo, pull_number: at.pullNumber, per_page: 100 };
  const reviews: unknown = (await deps.octokit.paginate?.<unknown>(route, params)) ?? (await deps.octokit.request(route, params)).data;
  if (!Array.isArray(reviews)) return [];
  return reviews.flatMap((r: unknown) => {
    const id = field(r, 'id');
    return typeof id === 'number' ? [{ id, login: text(field(field(r, 'user'), 'login')), state: text(field(r, 'state')) ?? '', sha: text(field(r, 'commit_id')) ?? '' }] : [];
  });
}

export interface PeopleSay {
  /** Who approved this commit. */
  approved: string[];
  /** Whose request for changes still stands, on whatever commit it was made. */
  against: string[];
}

/** Where people with write access stand. Neither the author nor Forge's own account is one of them. */
export async function peopleSay(deps: HandlerDeps, at: ApprovalAt, pr: { sha: string; author?: string }): Promise<PeopleSay> {
  const me = await whoAmI(deps.octokit);
  // Forge may run as somebody's own account. Without knowing whose, no approval is surely a person's.
  if (!me) return { approved: [], against: [] };
  const latest = new Map<string, PastReview>();
  for (const review of await listReviews(deps, at)) {
    const { login } = review;
    if (!login || isBot({ login }) || isMine({ login }, me) || login.toLowerCase() === pr.author?.toLowerCase()) continue;
    // A comment says nothing about the approval or refusal before it.
    if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)) latest.set(login, review);
  }
  const said: PeopleSay = { approved: [], against: [] };
  for (const [login, { state, sha }] of latest) {
    const list = state === 'CHANGES_REQUESTED' ? said.against : state === 'APPROVED' && sha === pr.sha ? said.approved : undefined;
    if (list && (await hasWriteAccess(deps.octokit, at.owner, at.repo, login, deps.log))) list.push(login);
  }
  return said;
}

const names = (logins: string[]): string => logins.map((l) => `@${l}`).join(', ');

export interface Verdict {
  title: string;
  summary: string;
  isYes: boolean;
}

/**
 * The answer, from what speaks against going without a person and from what people said.
 * `least` is for when the review's own answer is not at hand, so that it is never taken for a yes.
 */
export function verdict(reasons: string[], needed: number, said: PeopleSay, least = 0): Verdict {
  const people = Math.max(needed, least, reasons.length ? 1 : 0);
  const why = [...reasons, ...(needed ? [`the rules for the files it changes ask for ${needed === 1 ? 'a person' : `${needed} people`}`] : [])].map((r) => `- ${r}`).join('\n');
  if (said.against.length) {
    const summary = `${names(said.against)} asked for changes. Their approval settles it; if the request was dismissed, comment \`/review\`.`;
    return { isYes: false, title: 'Changes requested', summary: why ? `${summary}\n\nBesides that:\n\n${why}` : summary };
  }
  if (people === 0) return { isYes: true, title: 'Within the approval policy', summary: 'The review found nothing, and the change is within the limits this repository set.' };
  if (said.approved.length >= people) return { isYes: true, title: BY_PEOPLE, summary: `${names(said.approved)} approved this commit.${why ? `\n\nIt needed a person because:\n\n${why}` : ''}` };
  const soFar = said.approved.length ? ` ${said.approved.length} approved it so far: ${names(said.approved)}.` : '';
  return people === 1
    ? { isYes: false, title: 'Needs a person', summary: `A person needs to review this:\n\n${why}` }
    : { isYes: false, title: `Needs ${people} people`, summary: `${people} people need to approve this.${soFar}\n\n${why}` };
}

export async function postVerdict(deps: HandlerDeps, at: ApprovalAt, sha: string, v: Verdict, problem = ''): Promise<void> {
  try {
    await deps.octokit.rest.checks.create?.({
      owner: at.owner,
      repo: at.repo,
      head_sha: sha,
      name: APPROVAL_CHECK,
      status: 'completed',
      // GitHub lets `neutral` pass a required check, so a "no" has to be this.
      conclusion: v.isYes ? 'success' : 'action_required',
      output: { title: v.title, summary: [problem, v.summary].filter(Boolean).join('\n\n') },
    });
  } catch (err) {
    deps.log(`approval check not posted: ${err instanceof Error ? err.message : 'unknown'}`);
  }
}

/** Whether the check on this commit is green only because people approved it. */
async function isGreenByPeople(deps: HandlerDeps, at: ApprovalAt, sha: string): Promise<boolean> {
  try {
    const { data } = await deps.octokit.rest.checks.listForRef({ owner: at.owner, repo: at.repo, ref: sha, check_name: APPROVAL_CHECK });
    return data.check_runs.reduce<(typeof data.check_runs)[number] | undefined>((a, b) => (a && a.id > b.id ? a : b), undefined)?.output?.title === BY_PEOPLE;
  } catch (err) {
    deps.log(`could not read the approval check: ${err instanceof Error ? err.message : 'unknown'}`);
    return false;
  }
}

/**
 * Somebody approved, asked for changes, or had their review dismissed.
 *
 * What the review found is not kept, and is not needed: enough people outweigh
 * it, and with fewer the check on this commit already says what is missing.
 */
export async function handlePersonReview(deps: HandlerDeps, at: ApprovalAt): Promise<void> {
  const policy = deps.approvals;
  if (!policy || policy.mode === 'off') return;
  const pr = (await deps.octokit.rest.pulls.get({ owner: at.owner, repo: at.repo, pull_number: at.pullNumber })).data;
  if (pr.state === 'closed') return;
  const { sha } = pr.head;
  const said = await peopleSay(deps, at, { sha, author: pr.user?.login });
  const needed = peopleNeeded(policy, await fetchPrDiff(deps.octokit, at));
  const enough = said.approved.length >= Math.max(1, needed);
  if (said.against.length || enough) return postVerdict(deps, at, sha, verdict([], needed, said, 1));
  if (await isGreenByPeople(deps, at, sha)) {
    await postVerdict(deps, at, sha, verdict(['an approval it relied on was withdrawn; comment `/review` for a new answer'], needed, said));
  }
}
