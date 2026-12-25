import type { DatabaseSync } from 'node:sqlite';
import { BadRequest } from '../http.js';

/** Which runs a question is about, as SQL. Every other query starts from this. */

export interface Window {
  /** How far back to look. */
  days?: number;
  /**
   * Slide the whole window back by this many days.
   *
   * How the dashboard gets "18% more than the period before": the same query,
   * the same length of window, shifted. Comparing against half of a double-width
   * window would be a different question with a similar-looking answer.
   */
  shift?: number;
  owner?: string;
  repo?: string;
  flow?: string;
  skill?: string;
  status?: string;
  model?: string;
  actor?: string;
  trigger?: string;
  pr?: number;
  /** Whatever somebody typed in the search box. */
  q?: string;
  /** Minutes the reader is ahead of UTC, so that a day is their day. */
  tz?: number;
}

export type Row = Record<string, unknown>;
export type Param = string | number | null;
export interface Clause {
  sql: string;
  params: Param[];
}

export const all = (db: DatabaseSync, sql: string, params: Param[]): Row[] => db.prepare(sql).all(...params);
export const one = (db: DatabaseSync, sql: string, params: Param[]): Row => db.prepare(sql).get(...params) ?? {};
export const num = (v: unknown): number => Number(v ?? 0);

/** What somebody typed, as a LIKE pattern in which only we have wildcards. Pair with `ESCAPE '\\'`. */
export const like = (typed: string): string => `%${typed.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Add a condition to a clause that may be empty. */
export function and(clause: Clause, sql: string, ...params: Param[]): Clause {
  return { sql: clause.sql ? `${clause.sql} AND ${sql}` : `WHERE ${sql}`, params: [...clause.params, ...params] };
}

/** `#12` is a pull request or issue, `run_1a2b3c4d` a run, and anything else could be anywhere. */
function search(q: string, prefix: string): Clause {
  const number = /^#(\d{1,9})$/.exec(q)?.[1];
  if (number) return { sql: `(${prefix}pr_number = ? OR ${prefix}issue_number = ?)`, params: [Number(number), Number(number)] };
  const run = /^run_([0-9a-f]{4,})$/i.exec(q)?.[1];
  if (run) return { sql: `${prefix}id LIKE ?`, params: [`%${run}`] };
  const columns = [`${prefix}owner || '/' || ${prefix}repo`, ...['actor', 'error', 'skill', 'routine', 'flow', 'trigger', 'model'].map((c) => prefix + c)];
  return { sql: `(${columns.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ')})`, params: columns.map(() => like(q)) };
}

/**
 * Build the shared WHERE clause.
 *
 * Every filter is a bound parameter. The column names are literals in this
 * file and never come from a request, which is what keeps the string
 * concatenation here safe.
 */
export function where(w: Window, now: number, prefix = 'runs.'): Clause {
  let clause: Clause = { sql: '', params: [] };
  const day = 86_400_000;
  const shift = (w.shift ?? 0) * day;
  if (w.days && w.days > 0) clause = and(clause, `${prefix}started_at >= ?`, now - w.days * day - shift);
  if (shift > 0) clause = and(clause, `${prefix}started_at < ?`, now - shift);
  for (const [col, val] of [
    ['owner', w.owner],
    ['repo', w.repo],
    ['flow', w.flow],
    ['skill', w.skill],
    ['status', w.status],
    ['model', w.model],
    ['actor', w.actor],
    ['trigger', w.trigger],
    ['pr_number', w.pr],
  ] as const) {
    if (val) clause = and(clause, `${prefix}${col} = ?`, val);
  }
  if (w.q) {
    const found = search(w.q.trim(), prefix);
    clause = and(clause, found.sql, ...found.params);
  }
  return clause;
}

const DIMENSIONS = [
  'flow', 'model', 'provider', 'owner', 'repo', 'skill', 'routine',
  'surface', 'status', 'stopped_by', 'trigger', 'actor',
] as const;

/** What a dimension is in SQL. The name comes from a request, so only names listed here become SQL. */
export function dimension(name: string, prefix = ''): string {
  if (name === 'repository') return `${prefix}owner || '/' || ${prefix}repo`;
  const column = DIMENSIONS.find((d) => d === name);
  if (!column) throw new BadRequest(`not a groupable column: ${name.slice(0, 40)}`);
  return prefix + column;
}

/** The hour or day a run started in, where the reader is. Hours when the window is too short for days to say anything. */
export function bucket(w: Window, prefix = ''): string {
  const local = `(${prefix}started_at / 1000 + ${Math.trunc(w.tz ?? 0) * 60})`;
  return w.days && w.days <= 2 ? `strftime('%Y-%m-%dT%H', ${local}, 'unixepoch')` : `date(${local}, 'unixepoch')`;
}

export interface Page {
  rows: Row[];
  /** How many there are over all pages. */
  total: number;
}
