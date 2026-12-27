import { peopleNeeded, reasonsAgainst } from '../approval.js';
import { isBot, isMine, whoAmI } from '../identity.js';
import { hasWriteAccess } from '../permissions.js';
import type { ReviewFinding } from '../review.js';
import { trustedPaths } from './agentRun.js';
import { listReviews, peopleSay, postVerdict, verdict, type ApprovalAt as At } from './approvalPeople.js';
import { reasonsFromQuestions } from './approvalQuestions.js';
import { DISPLAY, type HandlerDeps } from './deps.js';
import type { PullRequest } from './review.js';

/** One page of commits. A longer pull request is not one to approve unseen. */
const MAX_COMMITS = 100;

interface Approval {
  id: number;
  sha: string;
}

const field = (v: unknown, name: string): unknown => (typeof v === 'object' && v !== null ? Reflect.get(v, name) : undefined);
const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** Forge's own approvals that still count. */
async function ownApprovals(deps: HandlerDeps, at: At): Promise<Approval[]> {
  const me = await whoAmI(deps.octokit);
  return (await listReviews(deps, at)).filter((r) => r.state === 'APPROVED' && isMine({ login: r.login }, me));
}

async function dismiss(deps: HandlerDeps, at: At, approvals: Approval[], message: string): Promise<void> {
  for (const { id } of approvals) {
    await deps.octokit.request('PUT /repos/{owner}/{repo}/pulls/{pull_number}/reviews/{review_id}/dismissals', {
      owner: at.owner,
      repo: at.repo,
      pull_number: at.pullNumber,
      review_id: id,
      message,
      event: 'DISMISS',
    });
    deps.log(`withdrew an approval of #${at.pullNumber}`);
  }
}

/** Whether there is an approval to withdraw, asked before a run is recorded for it. */
export async function hasApproval(deps: HandlerDeps, at: At): Promise<boolean> {
  return (await ownApprovals(deps, at)).length > 0;
}

/** After a push or a new base branch, what Forge approved is no longer what would be merged. */
export async function handleStaleApproval(deps: HandlerDeps, at: At): Promise<void> {
  await dismiss(deps, at, await ownApprovals(deps, at), 'The pull request changed after this approval.');
}

/** Whether Forge wrote any of it. An answer that cannot be had counts as yes. */
async function isOwnWork(deps: HandlerDeps, at: At): Promise<boolean> {
  try {
    const me = await whoAmI(deps.octokit);
    const { data } = await deps.octokit.request('GET /repos/{owner}/{repo}/pulls/{pull_number}/commits', {
      owner: at.owner,
      repo: at.repo,
      pull_number: at.pullNumber,
      per_page: MAX_COMMITS,
    });
    if (!me || !Array.isArray(data) || data.length === 0 || data.length >= MAX_COMMITS) return true;
    const email = process.env.FORGE_GIT_EMAIL || 'forge@users.noreply.github.com';
    return data.some((c: unknown) =>
      ['author', 'committer'].some(
        (who) => isMine({ login: text(field(field(c, who), 'login')) }, me) || field(field(field(c, 'commit'), who), 'email') === email,
      ),
    );
  } catch {
    return true;
  }
}

export interface Reviewed {
  at: At;
  pr: PullRequest;
  diff: string;
  whole: boolean;
  findings: ReviewFinding[];
  incomplete?: string;
  /** USD the run may still spend. */
  leftUsd: number;
}

/** Apply the repository's approval policy to a review that was just posted. */
export async function settleApproval(deps: HandlerDeps, r: Reviewed): Promise<void> {
  const policy = deps.approvals;
  if (!policy || policy.mode === 'off') return;
  const { at, pr } = r;
  const { sha } = pr.head;
  const target = { owner: at.owner, repo: at.repo, pull_number: at.pullNumber };
  const now = async () => (await deps.octokit.rest.pulls.get(target)).data;
  const author = pr.user?.login;

  const reasons = reasonsAgainst(policy, {
    diff: r.diff,
    findings: r.findings,
    ...(r.incomplete ? { incomplete: r.incomplete } : {}),
    whole: r.whole,
    fork: pr.head.repo?.full_name?.toLowerCase() !== `${at.owner}/${at.repo}`.toLowerCase(),
    draft: pr.draft ?? false,
    authorTrusted: !isBot({ login: author }) && (await hasWriteAccess(deps.octokit, at.owner, at.repo, author, deps.log)),
    ownWork: await isOwnWork(deps, at),
    rulePaths: trustedPaths(deps),
  });
  const needed = peopleNeeded(policy, r.diff);
  // Only what would go in without a person is worth a model call.
  if (!reasons.length && !needed) reasons.push(...(await reasonsFromQuestions(deps, policy.questions, r.diff, r.leftUsd)));
  const latest = await now();
  if (latest.head.sha !== sha || latest.base.ref !== pr.base.ref || latest.state === 'closed') reasons.push('it changed while it was being reviewed');

  const said = await peopleSay(deps, at, { sha, author }).catch((err: unknown) => {
    deps.log(`could not read the reviews: ${err instanceof Error ? err.message : 'unknown'}`);
    reasons.push('GitHub did not say who has reviewed it');
    return { approved: [], against: [] };
  });
  // An approval by Forge would count as one of the people a rule asks for.
  const mayApprove = !reasons.length && !needed && !said.against.length;

  let problem = '';
  if (policy.mode === 'approve') {
    try {
      const mine = await ownApprovals(deps, at);
      if (!mayApprove) {
        await dismiss(deps, at, mine, 'This pull request needs a person to look at it.');
      } else if (!mine.some((a) => a.sha === sha)) {
        await deps.octokit.rest.pulls.createReview({
          ...target,
          commit_id: sha,
          event: 'APPROVE',
          body: `✅ ${DISPLAY} reviewed all of \`${sha.slice(0, 7)}\` and found nothing, and it is within the limits set by \`approvals\` in \`.github/agent.yml\`. A push withdraws this approval.`,
        });
        // A push that landed in between was announced before there was anything to withdraw.
        if ((await now()).head.sha !== sha) await handleStaleApproval(deps, at);
      }
    } catch (err) {
      deps.log(`approval: ${err instanceof Error ? err.message : 'unknown'}`);
      problem = !mayApprove
        ? '⚠️ Forge could not withdraw its earlier approval. Dismiss it by hand; the run log says why.'
        : '⚠️ Forge could not approve it. The run log says why; often the repository or its token does not allow it.';
    }
  }
  await postVerdict(deps, at, sha, verdict(reasons, needed, said), problem);
}
