import type { DatabaseSync } from 'node:sqlite';
import { all, and, bucket, dimension, one, where, type Row, type Window } from './window.js';

/** What there is to show for the runs, added up. The list itself is in `runs.ts`. */

export function outputSummary(db: DatabaseSync, w: Window, now = Date.now()): Row {
  const { sql, params } = where(w, now, 'r.');
  const made = one(
    db,
    `SELECT COUNT(*) total, COUNT(DISTINCT r.id) runs, COUNT(DISTINCT r.owner || '/' || r.repo) repos, COUNT(DISTINCT r.actor) people
       FROM outputs o JOIN runs r ON r.id = o.run_id ${sql}`,
    params,
  );
  // Apart from the count, because a run that made two things was paid for once.
  const paid = and(where(w, now, 'r.'), 'EXISTS (SELECT 1 FROM outputs o WHERE o.run_id = r.id)');
  return { ...made, ...one(db, `SELECT COALESCE(SUM(r.usd), 0) usd FROM runs r ${paid.sql}`, paid.params) };
}

export function outputSeries(db: DatabaseSync, w: Window, now = Date.now()): Row[] {
  const { sql, params } = where(w, now, 'r.');
  return all(
    db,
    `SELECT ${bucket(w, 'r.')} bucket, o.kind key, COUNT(*) n
       FROM outputs o JOIN runs r ON r.id = o.run_id ${sql}
      GROUP BY bucket, o.kind ORDER BY bucket, o.kind`,
    params,
  );
}

export function outputGroups(db: DatabaseSync, by: string, w: Window, now = Date.now()): Row[] {
  const key = dimension(by, 'r.');
  const clause = and(where(w, now, 'r.'), `${key} IS NOT NULL`);
  return all(db, `SELECT ${key} key, COUNT(*) n FROM outputs o JOIN runs r ON r.id = o.run_id ${clause.sql} GROUP BY 1 ORDER BY n DESC, 1 LIMIT 100`, clause.params);
}
