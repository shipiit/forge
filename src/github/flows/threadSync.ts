import { isMine, whoAmI } from '../identity.js';
import type { ReviewFinding } from '../review.js';
import {
  REVIEW_THREADS_QUERY,
  RESOLVE_THREAD_MUTATION,
  parseThreads,
  planThreads,
  type ExistingComment,
  type ThreadPlan,
  type ThreadsResponse,
} from '../threads.js';
import type { HandlerDeps } from './deps.js';

/** A hundred threads each; more than this and the oldest are a different conversation. */
const MAX_THREAD_PAGES = 10;

/**
 * Reconcile this review against what is already on the pull request.
 *
 * Skips findings already commented, and resolves threads whose finding is gone.
 * Needs GraphQL — `resolveReviewThread` has no REST equivalent — so it degrades
 * to "post everything" wherever GraphQL is unavailable rather than failing the
 * review outright.
 */
export async function reconcileThreads(
  deps: HandlerDeps,
  args: { owner: string; repo: string; pullNumber: number },
  findings: ReviewFinding[],
  scope?: ReadonlySet<string>,
): Promise<ThreadPlan> {
  const fallback: ThreadPlan = { toPost: findings, alreadyPosted: [], stillOpen: [], toResolve: [] };
  const graphql = deps.octokit.graphql;
  if (!graphql) return fallback;

  try {
    const me = await whoAmI(deps.octokit);
    const existing: ExistingComment[] = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_THREAD_PAGES; page++) {
      const res = (await graphql(REVIEW_THREADS_QUERY, { owner: args.owner, repo: args.repo, number: args.pullNumber, after })) as ThreadsResponse;
      existing.push(...parseThreads(res, (author) => isMine(author, me)));
      const info = res.repository?.pullRequest?.reviewThreads?.pageInfo;
      if (!info?.hasNextPage || !info.endCursor) break;
      after = info.endCursor;
    }
    const plan = planThreads(findings, existing, scope);

    for (const threadId of plan.toResolve) {
      try {
        await graphql(RESOLVE_THREAD_MUTATION, { threadId });
      } catch (err) {
        deps.log(`could not resolve a thread: ${(err as Error).message}`);
      }
    }
    if (plan.toResolve.length) deps.log(`resolved ${plan.toResolve.length} thread(s) whose finding is fixed`);
    if (plan.alreadyPosted.length) deps.log(`skipped ${plan.alreadyPosted.length} finding(s) already commented`);
    return plan;
  } catch (err) {
    deps.log(`thread reconciliation unavailable: ${(err as Error).message}`);
    return fallback;
  }
}
