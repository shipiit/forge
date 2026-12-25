import { createHash } from 'node:crypto';
import type { OctokitLike } from './pr.js';

/**
 * Review only what a push changed.
 *
 * Every push to an open pull request used to re-review all of it: the same
 * files, the same tokens, the same conclusions, to find out about the one file
 * that moved. Forge records the commit it reviewed in its own comment, asks
 * GitHub which files changed since, and reviews the pull request's changes in
 * those files only. When nothing reviewable moved — a merge from the base
 * branch, a docs-only push outside the diff — it says so and spends nothing.
 *
 * After a rebase GitHub cannot say what changed, because the old commit is no
 * longer in the branch. So Forge also records what the pull request did to each
 * file, and compares that.
 *
 * Anything it cannot establish (no marker, an API error) falls back to the full
 * review. Being wrong here costs a missed bug; reviewing too much only costs money.
 */

/** What the last finished review covered. */
export interface Reviewed {
  sha: string;
  /** One digest for each file's part of the diff. Empty when there were too many. */
  parts: string[];
}

const MARKER = /<!-- forge-reviewed-sha: ([0-9a-f]{40}) -->(?:\n<!-- forge-reviewed-parts: ([0-9a-f ]+) -->)?/gi;
/** The digests share a comment with the review, and GitHub limits its length. */
const MAX_PARTS = 300;

export function reviewedMarker(sha: string): string {
  return /^[0-9a-f]{40}$/i.test(sha) ? `<!-- forge-reviewed-sha: ${sha.toLowerCase()} -->` : '';
}

export function renderReviewed(reviewed: Reviewed | undefined): string {
  const marker = reviewedMarker(reviewed?.sha ?? '');
  return marker && reviewed?.parts.length ? `${marker}\n<!-- forge-reviewed-parts: ${reviewed.parts.join(' ')} -->` : marker;
}

/** The last marker in the comment: Forge appends its own, after any text that quotes one. */
export function parseReviewed(body: string | null | undefined): Reviewed | undefined {
  const last = [...(body ?? '').matchAll(MARKER)].at(-1);
  return last?.[1] ? { sha: last[1].toLowerCase(), parts: last[2]?.split(' ') ?? [] } : undefined;
}

const sections = (diff: string): string[] => diff.split(/^(?=diff --git )/m).filter((s) => s.startsWith('diff --git '));

/**
 * What a change to one file says, whatever line it is on. The names of the
 * functions around it stay in, so a change moved into another one is different.
 * A binary file shows no lines, so there the blob ids have to stay in too.
 */
function digest(section: string): string {
  const said = section.replace(/^@@ -\S+ \+\S+ @@/gm, '@@');
  const same = /^(?:Binary files |GIT binary patch)/m.test(said) ? said : said.replace(/^index [0-9a-f]+\.\.[0-9a-f]+/m, 'index');
  return createHash('sha256').update(same).digest('hex').slice(0, 32);
}

export function reviewParts(diff: string): string[] {
  const parts = sections(diff).map(digest);
  return parts.length > MAX_PARTS ? [] : parts;
}

/** The files in `diff` that do not say what they said when `parts` was recorded. */
export function changedParts(diff: string, parts: readonly string[]): Set<string> {
  const known = new Set(parts);
  return new Set(sections(diff).flatMap((s) => (known.has(digest(s)) ? [] : [/^diff --git a\/.+? b\/(.+)$/m.exec(s)?.[1] ?? ''])).filter(Boolean));
}

/** Files changed between two commits, or undefined if GitHub cannot say (force-push, error, too large). */
export async function filesChangedSince(
  octokit: OctokitLike,
  args: { owner: string; repo: string },
  from: string,
  to: string,
  log: (msg: string) => void = () => {},
): Promise<Set<string> | undefined> {
  try {
    const res = await octokit.request('GET /repos/{owner}/{repo}/compare/{basehead}', {
      owner: args.owner,
      repo: args.repo,
      basehead: `${from}...${to}`,
      per_page: 300,
    });
    const data: unknown = res.data;
    const files = typeof data === 'object' && data !== null ? Reflect.get(data, 'files') : undefined;
    const status = typeof data === 'object' && data !== null ? Reflect.get(data, 'status') : undefined;
    // "diverged" or "behind" means the old head is not an ancestor: a rebase or
    // force-push. The compare no longer describes "what this push added".
    if (status !== 'ahead' && status !== 'identical') return undefined;
    if (!Array.isArray(files)) return undefined;
    // GitHub caps a compare at 300 files; past that, the list is incomplete.
    if (files.length >= 300) return undefined;
    return new Set(
      files
        .map((f) => (typeof f === 'object' && f !== null ? Reflect.get(f, 'filename') : undefined))
        .filter((n): n is string => typeof n === 'string'),
    );
  } catch (err) {
    log(`incremental: could not compare ${from.slice(0, 7)}...${to.slice(0, 7)} (${err instanceof Error ? err.message : 'unknown'})`);
    return undefined;
  }
}

/** The pull request's diff, keeping only the files in `keep`. */
export function filterDiff(diff: string, keep: ReadonlySet<string>): string {
  const sections = diff.split(/^(?=diff --git )/m);
  return sections
    .filter((s) => {
      const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(s);
      return m ? keep.has(m[2]!) || keep.has(m[1]!) : false;
    })
    .join('');
}
