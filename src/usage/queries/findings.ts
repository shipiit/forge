import type { DatabaseSync } from 'node:sqlite';
import { all, and, like, num, one, where, type Clause, type Page, type Row, type Window } from './window.js';
import { BadRequest } from '../http.js';

/** What reviews and audits reported. */

/** Findings by severity and lens, so the security picture is one query. */
export function findingStats(db: DatabaseSync, w: Window, now = Date.now()): Row[] {
  const { sql, params } = where(w, now);
  const scoped = sql ? `WHERE run_id IN (SELECT id FROM runs ${sql})` : '';
  return all(
    db,
    `SELECT severity, lens, COUNT(*) n, SUM(pre_existing) pre_existing, SUM(posted_inline) posted
       FROM findings ${scoped} GROUP BY severity, lens`,
    params,
  );
}

/** Findings by day and severity — the security trend, not just a total. */
export function findingTrend(db: DatabaseSync, w: Window, now = Date.now()): Row[] {
  const { sql, params } = where(w, now, 'r.');
  return all(
    db,
    `SELECT date(r.started_at / 1000, 'unixepoch') day, f.severity, COUNT(*) n
       FROM findings f JOIN runs r ON r.id = f.run_id ${sql}
      GROUP BY day, f.severity ORDER BY day`,
    params,
  );
}

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;

export interface FindingFilter {
  severity?: string;
  lens?: string;
  category?: string;
  file?: string;
  /** Only what the change itself introduced. */
  fresh?: boolean;
}

/** The search box means the finding here, not only the run it came from. */
function findingWhere({ q, ...w }: Window, f: FindingFilter, now: number): Clause {
  let clause = where(w, now, 'r.');
  for (const [col, val] of [['severity', f.severity], ['lens', f.lens], ['category', f.category], ['file', f.file]] as const) {
    if (val) clause = and(clause, `f.${col} = ?`, val);
  }
  if (f.fresh) clause = and(clause, 'f.pre_existing = 0');
  const number = q && /^#(\d{1,9})$/.exec(q.trim())?.[1];
  if (number) return and(clause, 'r.pr_number = ?', Number(number));
  if (q) {
    const columns = ['f.title', 'f.file', 'f.category', "r.owner || '/' || r.repo", 'r.actor'];
    clause = and(clause, `(${columns.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ')})`, ...columns.map(() => like(q.trim())));
  }
  return clause;
}

// The list leaves out body and suggestion: a page of fifty stays small, and
// the text is fetched for the one finding somebody opens.
const LISTED = `f.id, f.run_id, f.file, f.line, f.start_line, f.lens, f.severity, f.category, f.title,
            f.pre_existing, f.posted_inline, (f.suggestion IS NOT NULL) has_fix,
            r.owner, r.repo, r.flow, r.started_at, r.result_url, r.pr_number, r.issue_number`;

/** Findings themselves, newest first, with the run they came from. */
export function findingsList(
  db: DatabaseSync,
  w: Window & { limit?: number; offset?: number; severity?: string },
  now = Date.now(),
): Row[] {
  return findingsPage(db, w, { ...(w.severity ? { severity: w.severity } : {}) }, { ...w, limit: w.limit ?? 100 }, now).rows;
}

const WORST_FIRST = `CASE f.severity ${SEVERITIES.map((s, i) => `WHEN '${s}' THEN ${i}`).join(' ')} ELSE ${SEVERITIES.length} END`;

export function findingsPage(
  db: DatabaseSync,
  w: Window,
  f: FindingFilter,
  page: { limit?: number; offset?: number; sort?: 'severity' | 'newest' },
  now = Date.now(),
): Page {
  const { sql, params } = findingWhere(w, f, now);
  const from = `FROM findings f JOIN runs r ON r.id = f.run_id ${sql}`;
  const order = page.sort === 'severity' ? `${WORST_FIRST}, r.started_at DESC, f.id` : 'r.started_at DESC, f.id';
  const limit = Math.min(500, Math.max(1, Math.floor(page.limit ?? 50)));
  return {
    rows: all(db, `SELECT ${LISTED} ${from} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, limit, Math.max(0, Math.floor(page.offset ?? 0))]),
    total: num(one(db, `SELECT COUNT(*) n ${from}`, params).n),
  };
}

const GROUPS: Record<string, string> = {
  severity: 'f.severity',
  lens: 'f.lens',
  category: 'f.category',
  file: 'f.file',
  repository: "r.owner || '/' || r.repo",
};

/** How often each rule, file or repository comes up, over everything the filters match. */
export function findingGroups(db: DatabaseSync, by: string, w: Window, f: FindingFilter, now = Date.now()): Row[] {
  const column = Object.hasOwn(GROUPS, by) ? GROUPS[by] : undefined;
  if (!column) throw new BadRequest('not something findings are grouped by');
  const { sql, params } = findingWhere(w, f, now);
  return all(
    db,
    `SELECT ${column} key, COUNT(*) n FROM findings f JOIN runs r ON r.id = f.run_id ${sql}
      GROUP BY 1 HAVING key IS NOT NULL ORDER BY n DESC, key LIMIT 50`,
    params,
  );
}

/** One finding in full: its explanation, its fix, and where it came from. */
export function findingDetail(db: DatabaseSync, id: string): Row | undefined {
  return all(
    db,
    `SELECT f.*, r.owner, r.repo, r.flow, r.model, r.started_at, r.result_url, r.pr_number, r.issue_number
       FROM findings f JOIN runs r ON r.id = f.run_id WHERE f.id = ?`,
    [id],
  )[0];
}
