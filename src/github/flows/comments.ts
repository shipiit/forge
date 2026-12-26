import type { CommentLike } from '../context.js';
import { isBot, isMine, whoAmI } from '../identity.js';
import { parseReviewed, type Reviewed } from '../incremental.js';
import { isNamed } from '../names.js';
import type { HandlerDeps } from './deps.js';

type Octokit = HandlerDeps['octokit'];

interface Thread {
  owner: string;
  repo: string;
  issueNumber: number;
}

interface ThreadComment {
  id?: number;
  body?: string;
  user: { login: string } | null;
}

export const REVIEW_MARKER = '<!-- forge-review -->';
const SCAN_MARKER = '<!-- forge-scan -->';

/** Every comment on an issue or pull request, oldest first. */
async function listAll(octokit: Octokit, t: Thread): Promise<ThreadComment[]> {
  const list = octokit.rest.issues.listComments;
  const params = { owner: t.owner, repo: t.repo, issue_number: t.issueNumber, per_page: 100 };
  const pages = await octokit.paginate?.<ThreadComment>(list, params);
  return pages ?? (await list(params)).data;
}

/** What people wrote in the thread. Bots are left out unless the settings name them, and Forge always is. */
export async function peopleSaid(deps: Pick<HandlerDeps, 'octokit' | 'commentsFrom'>, t: Thread): Promise<CommentLike[]> {
  const { include, exclude } = deps.commentsFrom ?? { include: [], exclude: [] };
  const me = await whoAmI(deps.octokit);
  const isWanted = (login: string | undefined): boolean =>
    !isNamed(login, exclude) && (include.length ? isNamed(login, include) : !isBot({ login }));
  return (await listAll(deps.octokit, t)).flatMap((c) =>
    c.body && isWanted(c.user?.login) && !isMine(c.user ?? {}, me) ? [{ user: c.user?.login ?? 'user', body: c.body }] : [],
  );
}

/** The same as `findOwn`, but an answer that cannot be had is an error, and not a "no". */
export async function findOwnOrThrow(octokit: Octokit, t: Thread, marker: string): Promise<ThreadComment | undefined> {
  const me = await whoAmI(octokit);
  if (!me) throw new Error('GitHub did not say which account Forge is using');
  return (await listAll(octokit, t)).filter((c) => c.body?.includes(marker) && isMine(c.user ?? {}, me)).at(-1);
}

/**
 * The newest comment Forge itself left with this marker.
 *
 * Never throws: not being able to list comments is a reason to post a new one,
 * not a reason to lose the report.
 */
export async function findOwn(octokit: Octokit, t: Thread, marker: string): Promise<ThreadComment | undefined> {
  try {
    return await findOwnOrThrow(octokit, t, marker);
  } catch {
    return undefined;
  }
}

/** Forge's review comment on a pull request, and what it says was last reviewed. */
export async function previousReview(
  octokit: Octokit,
  args: { owner: string; repo: string; pullNumber: number },
): Promise<{ id?: number; reviewed?: Reviewed }> {
  const own = await findOwn(octokit, { ...args, issueNumber: args.pullNumber }, REVIEW_MARKER);
  return { id: own?.id, reviewed: parseReviewed(own?.body) };
}

export async function findScanComment(octokit: Octokit, t: Thread): Promise<number | undefined> {
  return (await findOwn(octokit, t, SCAN_MARKER))?.id;
}
