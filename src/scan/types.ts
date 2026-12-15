import type { ReviewFinding } from '../github/review.js';

/**
 * Deterministic scanners.
 *
 * The model is good at "is this reachable and does it matter" and bad at
 * "check all four thousand lines for the same pattern, reliably, every time".
 * These do the second thing: no model call, no tokens, same answer twice.
 * Their output joins the model's findings and is triaged alongside them.
 */

export interface ScanFile {
  /** Repository-relative path. */
  path: string;
  text: string;
}

export interface ScanContext {
  /** Repository root, for scanners that need to read more than they were given. */
  cwd: string;
  /**
   * Restrict to these paths. A pull-request review scans the change; an audit
   * scans everything. Empty means everything.
   */
  only?: Set<string>;
  /**
   * The commit a pull request merges into. Lets a scanner report what the
   * change introduced rather than everything the file already contained.
   */
  base?: string;
  /**
   * Fetch a commit into `cwd`, for a base a shallow clone lacks. A clone's
   * remote carries no credentials, so without this a private repository's base
   * cannot be fetched. Absent, scanners fall back to `git fetch origin`.
   */
  fetch?: (ref: string) => Promise<void>;
}

export interface Scanner {
  name: string;
  /** Cheap check so a scanner can skip a file without reading it. */
  handles(path: string): boolean;
  scan(file: ScanFile, ctx: ScanContext): ReviewFinding[];
  /**
   * Every handled file at once, for checks that compare files against the base
   * or need the network. Must not throw for a reason that is not a bug.
   */
  scanAll?(files: ScanFile[], ctx: ScanContext): Promise<ReviewFinding[]>;
}

/**
 * Identity of a finding, for merging.
 *
 * File, rule and line — not the title. A model writing prose calls it "Action
 * pinned to a mutable reference" and the scanner calls it "Action pinned to a
 * mutable ref"; keyed on the title those are two findings, and a review that
 * says the same thing twice in different words is worse than one that says it
 * once, because the reader now has to work out whether they are the same.
 */
export function findingKey(f: ReviewFinding): string {
  return [f.file, f.category, f.endLine].join('|');
}

const RANK: Record<ReviewFinding['severity'], number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

/** Of two reports of one problem, the one worth keeping. */
function pick(a: ReviewFinding, b: ReviewFinding): ReviewFinding {
  const bWins =
    RANK[b.severity] > RANK[a.severity] ||
    (RANK[b.severity] === RANK[a.severity] &&
      ((b.suggestion !== undefined && a.suggestion === undefined) ||
        (b.suggestion === undefined === (a.suggestion === undefined) && b.body.length > a.body.length)));
  const winner = bWins ? b : a;
  const other = bWins ? a : b;
  // The surviving comment keeps the longer explanation whichever report it
  // came from — that is nearly always the one with the reasoning in it.
  return { ...winner, body: other.body.length > winner.body.length ? other.body : winner.body };
}

/**
 * Merge findings from every source, keeping the most severe of any duplicate.
 *
 * One weakness legitimately surfaces from several places — a hardcoded key is
 * a secret finding, a pattern finding, and something the model also noticed.
 * Three comments on one line reads as three problems.
 *
 * Exact matches only: same file, same rule, same line.
 *
 * There was a second pass here that also merged reports of one rule a few
 * lines apart, to reconcile a model counting lines in a diff with a scanner
 * counting them in a file. It collapsed real findings. Six credentials on six
 * consecutive lines are six credentials — merging them means rotating one key
 * and leaving five live, which is worse than reporting the same thing twice.
 *
 * Reconciling the two sources belongs where the two sources meet, and
 * `mergeFindings` does it there by moving the model's finding onto the line
 * the scanner reported for that rule. Line proximity is not evidence of
 * sameness within a single source.
 */
export function dedupe(findings: ReviewFinding[]): ReviewFinding[] {
  const best = new Map<string, ReviewFinding>();
  for (const f of findings) {
    const key = findingKey(f);
    const seen = best.get(key);
    best.set(key, seen ? pick(seen, f) : f);
  }
  return [...best.values()];
}

export const TEST_PATH =
  /(?:^|\/)(?:tests?|__tests__|spec|fixtures?|__mocks__|testdata|evals?)\/|\.(?:test|spec)\.[jt]sx?$|_test\.(?:py|go|rb)$|(?:^|\/)test_[^/]+\.py$/i;

/** Is this finding pointing at a test fixture rather than at shipped code? */
export function inTestFile(f: { file: string }): boolean {
  return TEST_PATH.test(f.file);
}
