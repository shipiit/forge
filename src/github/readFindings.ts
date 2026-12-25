import type { ReviewFinding } from './review.js';

/** Unclosed lists to try before giving up; a real answer has one or two. */
const MAX_OPEN_LISTS = 50;

/** The index just past the bracket that closes the one at `start`, or -1. Brackets in strings do not count. */
export function closingBracket(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '[' || c === '{') depth++;
    else if ((c === ']' || c === '}') && --depth === 0) return i + 1;
  }
  return -1;
}

/**
 * The findings in a model's answer, and whether the answer can be trusted to
 * hold all of them.
 *
 * "Nothing is wrong" and "no usable answer" both come out as an empty list, and
 * only the first is a pass. `complete` is false when there is no list, when the
 * last one never closes, and when an entry in it is not a finding.
 */
export function readFindings(text: string): { findings: ReviewFinding[]; complete: boolean } {
  let found: unknown[] | undefined;
  let open = 0;
  // A list of objects, or an empty one that is not the `[]` in `items[]`.
  const start = /\[\s*\{|(?<![\w)\]])\[\s*\]/g;
  for (let m = start.exec(text); m && open < MAX_OPEN_LISTS; m = start.exec(text)) {
    const end = closingBracket(text, m.index);
    let parsed: unknown;
    try {
      parsed = end < 0 ? undefined : JSON.parse(text.slice(m.index, end));
    } catch {
      parsed = undefined;
    }
    if (Array.isArray(parsed)) {
      found = parsed;
      open = 0;
      start.lastIndex = end;
    } else {
      open++;
      start.lastIndex = m.index + 1;
    }
  }
  const findings = (found ?? []).filter(isFinding).map(normalise);
  return { findings, complete: found !== undefined && open === 0 && findings.length === found.length };
}

/** The findings alone, for callers that do not decide anything on an empty list. */
export function parseFindings(text: string): ReviewFinding[] {
  return readFindings(text).findings;
}

/**
 * Make a parsed finding safe to use without checking every field again.
 *
 * The model writes this JSON, so every optional string can arrive as an
 * explicit `null` rather than an absent key — and `null` passes a
 * `!== undefined` guard on its way to `.split`, which is how one finding took
 * down a whole review after the model had already been paid for it.
 *
 * Normalising once here means the rest of the pipeline can treat these as the
 * strings their types claim they are. Cheaper than a guard at every use, and
 * it cannot be forgotten at a new one.
 */
function normalise(f: ReviewFinding): ReviewFinding {
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
  const out: ReviewFinding = {
    ...f,
    body: str(f.body) ?? '',
    category: str(f.category) ?? '',
    lens: f.lens === 'security' ? 'security' : 'quality',
    // A start after the end is not a range; GitHub rejects the comment outright.
    startLine: typeof f.startLine === 'number' && f.startLine <= f.endLine ? f.startLine : f.endLine,
  };
  // Forge decides these two by looking and by running; an answer cannot claim them.
  delete out.misquoted;
  delete out.proof;
  const evidence = str(f.evidence);
  if (evidence === undefined) delete out.evidence;
  else out.evidence = evidence;
  const suggestion = str(f.suggestion);
  if (suggestion === undefined) delete out.suggestion;
  else out.suggestion = suggestion;
  return out;
}

function isFinding(x: unknown): x is ReviewFinding {
  const f = x as Partial<ReviewFinding>;
  return (
    typeof f === 'object' &&
    f !== null &&
    typeof f.file === 'string' &&
    typeof f.endLine === 'number' &&
    typeof f.title === 'string' &&
    (f.severity === 'critical' ||
      f.severity === 'high' ||
      f.severity === 'medium' ||
      f.severity === 'low' ||
      f.severity === 'info')
  );
}
