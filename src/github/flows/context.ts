import { MAX_READ_CHARS } from '../../agent/tools/fs.js';
import { readInside } from '../../agent/tools/jail.js';
import type { ContentPart } from '../../providers/types.js';
import { redactSecrets } from '../../util/resilience.js';
import { changedFiles, type ReviewFinding } from '../review.js';

/**
 * The changed files, in full, as one block of content.
 *
 * Bounded twice over: each file at the same cap `read_file` uses, and the
 * whole block at four times that. A pull request that rewrites a lockfile
 * would otherwise put half a million characters into the first message and
 * resend them on every turn afterwards — the exact cost this exists to avoid.
 * Past the budget the remaining files are named rather than included, so the
 * agent knows to read them and knows they were not hidden from it.
 */
export async function seedChangedFiles(
  cwd: string,
  diff: string,
  log: (m: string) => void,
): Promise<ContentPart | undefined> {
  const files = changedFiles(diff);
  if (files.length === 0) return undefined;

  const PER_FILE = MAX_READ_CHARS;
  const TOTAL = MAX_READ_CHARS * 4;
  const parts: string[] = [];
  const skipped: string[] = [];
  let used = 0;

  for (const rel of files) {
    if (used >= TOTAL) {
      skipped.push(rel);
      continue;
    }
    const text = await readInside(cwd, rel);
    if (text === undefined) continue; // deleted by this change, or a link leading out of the checkout
    const room = Math.min(PER_FILE, TOTAL - used);
    const clipped = text.length > room ? `${text.slice(0, room)}\n… [truncated — use read_file with offset for the rest]` : text;
    used += clipped.length;
    parts.push(`--- ${rel} ---\n${clipped}`);
  }

  if (parts.length === 0) return undefined;
  log(`seeded ${parts.length} changed file(s) into the review context${skipped.length ? `, ${skipped.length} too large to include` : ''}`);

  const tail = skipped.length
    ? `\n\nNot included, over the budget — read them if you need to: ${skipped.join(', ')}`
    : '';
  return {
    type: 'text',
    text:
      `Full contents of the files this pull request changes, at the head commit. ` +
      `You already have these — do not read them again. Read other files only when a specific ` +
      `question about reachability needs answering.\n\n${parts.join('\n\n')}${tail}`,
  };
}

/** How many scanner findings to name before the list stops being useful. */
const SCAN_SUMMARY_LIMIT = 40;

/**
 * The scan, as one turn of context for the model.
 *
 * Two things this deliberately does not do. It sends each finding's title and
 * location and never its body: a secret finding's body quotes the first
 * characters of what it matched, and there is no reason to put that in a prompt
 * when the title already says what was found. It is redacted anyway — a scanner
 * added later might put matched text in a title, and this should not be the
 * place that discovers it.
 *
 * And it is capped. A repository with a thousand findings would otherwise turn
 * the first turn of every review into a wall of list items, paid for by token.
 */
export function scanSummary(findings: ReviewFinding[]): { type: 'text'; text: string } {
  const shown = findings.slice(0, SCAN_SUMMARY_LIMIT);
  const rest = findings.length - shown.length;
  const lines = shown.map((f) => `- ${f.file}:${f.endLine} ${f.severity} ${f.category} — ${f.title}`);
  if (rest > 0) lines.push(`- …and ${rest} more of the same kind.`);

  return {
    type: 'text',
    text: redactSecrets(
      'A deterministic scan of the changed files already found these. Do not repeat them; ' +
        `judge whether each is reachable and say so only if you disagree:\n${lines.join('\n')}`,
    ),
  };
}
