import type { OctokitLike } from './pr.js';

/** An inline review comment, as REST lists it. */
export interface ReviewComment {
  id: number;
  /** The first comment of its thread; absent on that first one. */
  replyTo?: number;
  login: string;
  /** The author's standing in the repository: OWNER, MEMBER, COLLABORATOR, … */
  association: string;
  body: string;
  path: string;
  line?: number;
  hunk: string;
  /** The review it was submitted with. */
  reviewId?: number;
}

const get = (v: unknown, key: string): unknown => (typeof v === 'object' && v !== null ? Reflect.get(v, key) : undefined);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

export function parseReviewComments(data: unknown): ReviewComment[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((c: unknown) => {
    const id = num(get(c, 'id'));
    if (id === undefined) return [];
    const replyTo = num(get(c, 'in_reply_to_id'));
    const reviewId = num(get(c, 'pull_request_review_id'));
    const line = num(get(c, 'line')) ?? num(get(c, 'original_line'));
    return [
      {
        id,
        login: str(get(get(c, 'user'), 'login')),
        association: str(get(c, 'author_association')),
        body: str(get(c, 'body')),
        path: str(get(c, 'path')),
        hunk: str(get(c, 'diff_hunk')),
        ...(replyTo === undefined ? {} : { replyTo }),
        ...(line === undefined ? {} : { line }),
        ...(reviewId === undefined ? {} : { reviewId }),
      },
    ];
  });
}

/** Every inline comment on a pull request, oldest first. Empty when they cannot be read. */
export async function listReviewComments(
  octokit: OctokitLike,
  args: { owner: string; repo: string; pullNumber: number },
  log: (msg: string) => void,
): Promise<ReviewComment[]> {
  const route = 'GET /repos/{owner}/{repo}/pulls/{pull_number}/comments';
  const params = { owner: args.owner, repo: args.repo, pull_number: args.pullNumber, per_page: 100 };
  try {
    const all: unknown = octokit.paginate ? await octokit.paginate(route, params) : (await octokit.request(route, params)).data;
    return parseReviewComments(all);
  } catch (err) {
    log(`could not read the review comments: ${err instanceof Error ? err.message : 'unknown'}`);
    return [];
  }
}

/** The thread a comment starts, first comment first. */
export function threadOf(comments: readonly ReviewComment[], rootId: number): ReviewComment[] {
  return comments.filter((c) => c.id === rootId || c.replyTo === rootId);
}
