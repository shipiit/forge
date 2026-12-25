import type { DatabaseSync } from 'node:sqlite';
import { all, and, bucket, where, type Row, type Window } from './window.js';

/** How the tools behaved. */

/**
 * Per-tool reliability. The p95 is the point: a tool that is usually instant
 * and occasionally takes 40 seconds is the one worth knowing about, and a mean
 * hides it completely.
 */
export function toolStats(db: DatabaseSync, w: Window, now = Date.now()): Row[] {
  const { sql, params } = where(w, now, 'r.');
  return all(
    db,
    `WITH ranked AS (
       SELECT t.name, t.run_id, t.ok, t.duration_ms, t.output_bytes, r.started_at,
              ROW_NUMBER() OVER (PARTITION BY t.name ORDER BY t.duration_ms) - 1 pos,
              COUNT(*) OVER (PARTITION BY t.name) n
         FROM tool_calls t JOIN runs r ON r.id = t.run_id ${sql}
     )
     SELECT name, COUNT(*) calls, SUM(ok = 0) errors, AVG(duration_ms) avg_ms, SUM(duration_ms) total_ms,
            MAX(CASE WHEN pos = (n - 1) / 2 THEN duration_ms END) p50_ms,
            MAX(CASE WHEN pos = MIN(n - 1, n * 95 / 100) THEN duration_ms END) p95_ms,
            MAX(duration_ms) max_ms, SUM(output_bytes) bytes, COUNT(DISTINCT run_id) runs, MAX(started_at) last_at
       FROM ranked GROUP BY name ORDER BY calls DESC, name`,
    params,
  );
}

/** Calls, failures and time, per tool and hour or day. */
export function toolSeries(db: DatabaseSync, w: Window, now = Date.now()): Row[] {
  const { sql, params } = where(w, now, 'r.');
  return all(
    db,
    `SELECT ${bucket(w, 'r.')} bucket, t.name key, COUNT(*) calls, SUM(t.ok = 0) errors, COALESCE(SUM(t.duration_ms), 0) ms
       FROM tool_calls t JOIN runs r ON r.id = t.run_id ${sql}
      GROUP BY bucket, t.name ORDER BY bucket, calls DESC, t.name`,
    params,
  );
}

/** Failures that said the same thing, together: the first line to fix is the one on top. */
export function toolProblems(db: DatabaseSync, w: Window & { limit?: number; name?: string }, now = Date.now()): Row[] {
  let clause = and(where(w, now, 'r.'), 't.ok = 0');
  if (w.name) clause = and(clause, 't.name = ?', w.name);
  return all(
    db,
    // With MAX, SQLite takes the other columns from the row that has it.
    `SELECT t.name, substr(t.error, 1, 200) error, COUNT(*) n, MAX(r.started_at) last_at, r.id run_id
       FROM tool_calls t JOIN runs r ON r.id = t.run_id ${clause.sql}
      GROUP BY t.name, substr(t.error, 1, 200) ORDER BY n DESC, last_at DESC LIMIT ?`,
    [...clause.params, Math.min(100, w.limit ?? 20)],
  );
}

/** Which kinds of work call one tool. */
export function toolUses(db: DatabaseSync, w: Window, name: string, now = Date.now()): Row[] {
  const clause = and(where(w, now, 'r.'), 't.name = ?', name);
  return all(
    db,
    `SELECT r.flow key, COUNT(*) calls, SUM(t.ok = 0) errors
       FROM tool_calls t JOIN runs r ON r.id = t.run_id ${clause.sql}
      GROUP BY r.flow ORDER BY calls DESC, r.flow`,
    clause.params,
  );
}

/**
 * Average tool latency per day, per tool.
 *
 * `tool_calls` has no timestamp of its own — it is joined to its run, which is
 * both accurate enough for a trend line and one fewer column on the hottest
 * table in the schema.
 */
export function toolTrend(db: DatabaseSync, w: Window, now = Date.now()): Row[] {
  const { sql, params } = where(w, now, 'r.');
  return all(
    db,
    `SELECT t.name, date(r.started_at / 1000, 'unixepoch') day,
            AVG(t.duration_ms) avg_ms, COUNT(*) calls
       FROM tool_calls t JOIN runs r ON r.id = t.run_id ${sql}
      GROUP BY t.name, day ORDER BY day`,
    params,
  );
}

/**
 * Every tool failure, with its run. The aggregate says a tool fails 27% of the
 * time; this says what it actually said when it did.
 */
export function toolErrors(db: DatabaseSync, w: Window & { limit?: number; name?: string }, now = Date.now()): Row[] {
  let clause = and(where(w, now, 'r.'), 't.ok = 0');
  if (w.name) clause = and(clause, 't.name = ?', w.name);
  const limit = Math.min(300, Math.max(1, w.limit ?? 60));
  return all(
    db,
    `SELECT t.name, t.phase, t.turn_idx, t.duration_ms, t.error, t.args_preview,
            r.id run_id, r.owner, r.repo, r.flow, r.started_at
       FROM tool_calls t JOIN runs r ON r.id = t.run_id
      ${clause.sql}
      ORDER BY r.started_at DESC LIMIT ${limit}`,
    clause.params,
  );
}
