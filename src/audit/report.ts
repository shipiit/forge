import { closingBracket, readFindings } from '../github/readFindings.js';
import type { ReviewFinding } from '../github/review.js';
import type { AuditOutcome } from './run.js';
import { COVERAGE_ROWS, DYNAMIC_ONLY_ROWS, type AuditSlice } from './slices.js';

export type Verdict = 'PASS' | 'FAIL' | 'WARNING' | 'NOT TESTED';

export interface CoverageEntry {
  row: number;
  verdict: Verdict;
  note: string;
}

export interface SliceReport {
  findings: ReviewFinding[];
  coverage: CoverageEntry[];
  checked: string[];
  notTested: string[];
  /** False when the report was unreadable or cut off, so what is missing means nothing. */
  complete: boolean;
}

/** Objects to try before giving up on a report; a real one has a handful of braces ahead of it. */
const MAX_OPENINGS = 200;

const VERDICTS: ReadonlySet<string> = new Set(['PASS', 'FAIL', 'WARNING', 'NOT TESTED']);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isVerdict(v: unknown): v is Verdict {
  return typeof v === 'string' && VERDICTS.has(v);
}

function strings(v: unknown, max = 40): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, max).map((s) => s.slice(0, 300)) : [];
}

/** The last object in `text` with a `findings` key that parses, skipping braces that are only prose. */
function lastEnvelope(text: string): Record<string, unknown> | undefined {
  let found: Record<string, unknown> | undefined;
  const start = /\{\s*"/g;
  for (let m = start.exec(text), tries = 0; m && tries < MAX_OPENINGS; m = start.exec(text), tries++) {
    const end = closingBracket(text, m.index);
    if (end < 0) continue;
    try {
      const doc: unknown = JSON.parse(text.slice(m.index, end));
      if (isRecord(doc) && Array.isArray(doc.findings)) {
        found = doc;
        start.lastIndex = end;
      }
    } catch {
      // Prose or a code sample that opens like an object.
    }
  }
  return found;
}

/**
 * One slice's answer. Takes the object the prompt asks for; falls back to a
 * bare findings array, so a model that forgets the envelope still counts. A
 * report cut off part way keeps the findings it got to, and is not complete.
 */
export function parseSliceReport(text: string): SliceReport {
  const doc = lastEnvelope(text);
  if (doc) {
    const coverage = (Array.isArray(doc.coverage) ? doc.coverage : []).flatMap((c): CoverageEntry[] =>
      isRecord(c) && typeof c.row === 'number' && c.row in COVERAGE_ROWS && isVerdict(c.verdict)
        ? [{ row: c.row, verdict: c.verdict, note: typeof c.note === 'string' ? c.note.slice(0, 300) : '' }]
        : [],
    );
    return { ...readFindings(JSON.stringify(doc.findings)), coverage, checked: strings(doc.checked), notTested: strings(doc.notTested) };
  }
  const rest = { coverage: [], checked: [], notTested: [] };
  const key = /"findings"\s*:\s*(?=\[)/.exec(text);
  if (!key) return { ...readFindings(text), ...rest };
  const from = key.index + key[0].length;
  const end = closingBracket(text, from);
  return { findings: end < 0 ? [] : readFindings(text.slice(from, end)).findings, complete: false, ...rest };
}

/** What to tell a specialist whose report cannot be read. For `RunAgentOptions.accept`. */
export function askForReport(finalText: string): string | undefined {
  if (parseSliceReport(finalText).complete) return undefined;
  return 'That is not the report format. Reply with only the JSON object described in your instructions, with "findings", "coverage", "checked" and "notTested".';
}

const RANK: Record<Verdict, number> = { FAIL: 3, WARNING: 2, PASS: 1, 'NOT TESTED': 0 };

/**
 * One verdict per row across every slice: the worst one wins, because a row
 * one specialist passed and another failed has failed. A FAIL whose findings
 * the verifier then dropped becomes a WARNING — the slice suspected something
 * the code did not bear out. Rows nobody reported on are NOT TESTED, with why.
 */
export function mergeCoverage(
  entries: Array<CoverageEntry & { slice: string }>,
  opts: { confirmedSlices: ReadonlySet<string>; ranRows: ReadonlySet<number>; unfinishedRows?: ReadonlySet<number> },
): CoverageEntry[] {
  const best = new Map<number, CoverageEntry>();
  for (const e of entries) {
    const adjusted: CoverageEntry =
      e.verdict === 'FAIL' && !opts.confirmedSlices.has(e.slice)
        ? { row: e.row, verdict: 'WARNING', note: `${e.note} (suspected; not confirmed by verification)`.trim() }
        : { row: e.row, verdict: e.verdict, note: e.note };
    const seen = best.get(e.row);
    if (!seen || RANK[adjusted.verdict] > RANK[seen.verdict]) best.set(e.row, adjusted);
  }
  return Object.keys(COVERAGE_ROWS)
    .map(Number)
    .map((row) => {
      const got = best.get(row);
      if (got) return got;
      const why = DYNAMIC_ONLY_ROWS[row] ?? (opts.unfinishedRows?.has(row) ? 'the specialist did not finish' : opts.ranRows.has(row) ? 'the slice returned no verdict' : 'no slice covered it in this run');
      return { row, verdict: 'NOT TESTED' as const, note: why };
    });
}

const BADGE: Record<Verdict, string> = { PASS: '✅ PASS', FAIL: '❌ FAIL', WARNING: '⚠️ WARNING', 'NOT TESTED': '➖ NOT TESTED' };

function cell(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/** The coverage map as a collapsible Markdown table. */
export function renderCoverage(coverage: CoverageEntry[], slices: string[]): string {
  const counts = (['FAIL', 'WARNING', 'PASS', 'NOT TESTED'] as const).map((v) => `${coverage.filter((c) => c.verdict === v).length} ${v.toLowerCase()}`);
  return [
    '<details><summary><strong>Coverage map</strong> — ' + counts.join(' · ') + '</summary>',
    '',
    '| # | Area | Verdict | Evidence |',
    '|---:|---|---|---|',
    ...coverage.map((c) => `| ${c.row} | ${COVERAGE_ROWS[c.row]} | ${BADGE[c.verdict]} | ${cell(c.note) || '—'} |`),
    '',
    `<sub>Specialists this run: ${slices.join(', ')}. A static audit reads code; it never runs it.</sub>`,
    '',
    '</details>',
  ].join('\n');
}

/** What an audit did not do, said plainly: specialists that failed or stopped early, skipped ones, unverified findings. */
export function renderAuditNotes(
  o: Pick<AuditOutcome, 'verified' | 'rejected' | 'failed' | 'unfinished'>,
  skipped: Array<{ slice: AuditSlice; why: string }>,
): string {
  const lines = [
    o.verified
      ? `🔎 Every finding was re-checked against the code; ${o.rejected.length} dropped.`
      : '⚠️ Verification did not complete; these findings are unverified.',
    ...o.failed.map((id) => `⚠️ The ${id} specialist failed; its areas are NOT TESTED.`),
    ...o.unfinished.map((u) => `⚠️ The ${u.id} specialist did not finish: ${u.why}. What it would have passed is NOT TESTED.`),
    ...skipped.map((s) => `➖ Skipped ${s.slice.title}: ${s.why}.`),
  ];
  return `<sub>${lines.join('<br>')}</sub>`;
}
