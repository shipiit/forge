import type { DatabaseSync } from 'node:sqlite';
import { all, and, num, one, where, type Page, type Row, type Window } from './window.js';

/** The run log, and what runs left behind. */

/** Runs, newest first. Cursor is the last id seen. */
export function runs(db: DatabaseSync, w: Window & { limit?: number; before?: string }, now = Date.now()): Row[] {
  let clause = where(w, now);
  if (w.before) clause = and(clause, 'id < ?', w.before);
  const limit = Math.min(200, Math.max(1, w.limit ?? 50));
  return all(db, `SELECT * FROM runs ${clause.sql} ORDER BY id DESC LIMIT ${limit}`, clause.params);
}

const SORTS = {
  started: 'started_at',
  cost: 'usd',
  tokens: 'input_tokens + output_tokens + cache_read + cache_write',
  took: 'COALESCE(ended_at - started_at, 0)',
  turns: 'iterations',
};
export type RunSort = keyof typeof SORTS;
export const RUN_SORTS: readonly RunSort[] = ['started', 'cost', 'tokens', 'took', 'turns'];

export interface RunPage {
  limit?: number;
  offset?: number;
  sort?: RunSort;
  dir?: 'asc' | 'desc';
}

/** One page of the runs that match, in the order asked for, and how many match. */
export function runsPage(db: DatabaseSync, w: Window, page: RunPage, now = Date.now()): Page {
  const { sql, params } = where(w, now);
  const dir = page.dir === 'asc' ? 'ASC' : 'DESC';
  const rows = all(
    db,
    `SELECT *, (SELECT COUNT(*) FROM findings f WHERE f.run_id = runs.id) findings
       FROM runs ${sql} ORDER BY ${SORTS[page.sort ?? 'started']} ${dir}, id ${dir} LIMIT ? OFFSET ?`,
    [...params, page.limit ?? 50, page.offset ?? 0],
  );
  return { rows, total: num(one(db, `SELECT COUNT(*) n FROM runs ${sql}`, params).n) };
}

/** Everything about one run: the row, its turns, its tools, its findings. */
export function runDetail(db: DatabaseSync, id: string): Row | undefined {
  const run = one(db, `SELECT * FROM runs WHERE id = ?`, [id]);
  if (!run.id) return undefined;
  return {
    run,
    turns: all(db, `SELECT * FROM turns WHERE run_id = ? ORDER BY phase, idx`, [id]),
    tools: all(db, `SELECT * FROM tool_calls WHERE run_id = ? ORDER BY rowid`, [id]),
    findings: all(db, `SELECT * FROM findings WHERE run_id = ? ORDER BY severity`, [id]),
    artifacts: all(db, `SELECT id, kind, bytes, created_at FROM artifacts WHERE run_id = ?`, [id]),
    outputs: all(db, `SELECT kind, ref, url, title, created_at FROM outputs WHERE run_id = ? ORDER BY created_at`, [id]),
  };
}

/** An artifact's stored path, looked up by id — never taken from a request. */
export function artifactPath(db: DatabaseSync, id: string): { path: string; kind: string } | undefined {
  const row = one(db, `SELECT path, kind FROM artifacts WHERE id = ?`, [id]);
  return row.path ? { path: String(row.path), kind: String(row.kind) } : undefined;
}

/** Everything the agent produced — commits, PRs, issues — newest first. */
export function outputs(db: DatabaseSync, w: Window & { kind?: string; limit?: number }, now = Date.now()): Row[] {
  return outputsPage(db, w, { limit: w.limit ?? 100, ...(w.kind ? { kind: w.kind } : {}) }, now).rows;
}

export function outputsPage(db: DatabaseSync, w: Window, page: { kind?: string; limit?: number; offset?: number }, now = Date.now()): Page {
  let clause = where(w, now, 'r.');
  if (page.kind) clause = and(clause, 'o.kind = ?', page.kind);
  const from = `FROM outputs o JOIN runs r ON r.id = o.run_id ${clause.sql}`;
  return {
    rows: all(
      db,
      `SELECT o.kind, o.ref, o.url, o.title, o.created_at,
            r.id run_id, r.owner, r.repo, r.flow, r.actor, r.model, r.usd, r.started_at
       ${from} ORDER BY o.created_at DESC, o.id LIMIT ? OFFSET ?`,
      [...clause.params, Math.min(500, page.limit ?? 50), page.offset ?? 0],
    ),
    total: num(one(db, `SELECT COUNT(*) n ${from}`, clause.params).n),
  };
}

export function outputKinds(db: DatabaseSync, w: Window, now = Date.now()): Row[] {
  const { sql, params } = where(w, now, 'r.');
  return all(db, `SELECT o.kind, COUNT(*) n FROM outputs o JOIN runs r ON r.id = o.run_id ${sql} GROUP BY o.kind ORDER BY n DESC, o.kind`, params);
}
