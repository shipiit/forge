import { matchesPath } from '../../util/paths.js';
import { changedParts, filesChangedSince, filterDiff, type Reviewed } from '../incremental.js';
import { changedFiles } from '../review.js';
import type { HandlerDeps } from './deps.js';

export interface ReviewScope {
  /** The part of the pull request's diff to review. */
  diff: string;
  /** Files reviewed because a push changed them; undefined for a full review. */
  only?: ReadonlySet<string>;
}

/** The diff without the files `ignore_paths` names. */
export function withoutIgnored(diff: string, ignore: readonly string[]): string {
  if (ignore.length === 0) return diff;
  return filterDiff(diff, new Set(changedFiles(diff).filter((f) => !matchesPath(ignore, f))));
}

/**
 * What to review after a push: the pull request's changes in files that moved
 * since the last finished review. Anything uncertain falls back to all of it.
 */
export async function reviewScope(
  deps: HandlerDeps,
  args: { owner: string; repo: string },
  fullDiff: string,
  headSha: string,
  last: Reviewed | undefined,
): Promise<ReviewScope> {
  if (!last) return { diff: fullDiff };
  const since = last.sha === headSha ? new Set<string>() : await filesChangedSince(deps.octokit, args, last.sha, headSha, deps.log);
  const moved = since ?? (last.parts.length ? changedParts(fullDiff, last.parts) : undefined);
  if (!moved) return { diff: fullDiff };
  const inPull = new Set(changedFiles(fullDiff));
  const only = new Set([...moved].filter((f) => inPull.has(f)));
  deps.log(`incremental: ${only.size} of ${inPull.size} file(s) changed since ${last.sha.slice(0, 7)}`);
  return { diff: filterDiff(fullDiff, only), only };
}
