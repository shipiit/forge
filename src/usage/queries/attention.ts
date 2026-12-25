import type { DatabaseSync } from 'node:sqlite';
import { all, and, num, one, where, type Row, type Window } from './window.js';

/** A run normally takes minutes. One still open after this long lost its process. */
const STUCK_AFTER_MS = 2 * 3_600_000;
const FAILING = { minCalls: 10, share: 0.15 };

export interface Attention {
  /** Failed runs by what they said, most frequent first. `run_id` is the latest. */
  failures: Row[];
  stuck: Row[];
  /** The latest critical findings that a change introduced. */
  critical: Row[];
  criticalTotal: number;
  /** Tools that fail often enough to be costing turns. */
  tools: Row[];
}

/** What somebody running this should look at, rather than what there is. */
export function attention(db: DatabaseSync, w: Window, now = Date.now()): Attention {
  const failed = and(where(w, now), "status = 'failed'");
  const stuck = and(where(w, now), "status = 'running' AND started_at < ?", now - STUCK_AFTER_MS);
  const critical = and(where(w, now, 'r.'), "f.severity = 'critical' AND f.pre_existing = 0");
  const scope = where(w, now, 'r.');
  return {
    failures: all(db, `SELECT error, COUNT(*) n, MAX(id) run_id, MAX(started_at) at FROM runs ${failed.sql} GROUP BY error ORDER BY n DESC, at DESC LIMIT 4`, failed.params),
    stuck: all(db, `SELECT id, owner, repo, flow, started_at FROM runs ${stuck.sql} ORDER BY started_at DESC LIMIT 4`, stuck.params),
    critical: all(
      db,
      `SELECT f.id, f.title, f.file, f.line, r.owner, r.repo, r.pr_number, r.started_at
         FROM findings f JOIN runs r ON r.id = f.run_id ${critical.sql} ORDER BY r.started_at DESC, f.id LIMIT 4`,
      critical.params,
    ),
    criticalTotal: num(one(db, `SELECT COUNT(*) n FROM findings f JOIN runs r ON r.id = f.run_id ${critical.sql}`, critical.params).n),
    tools: all(
      db,
      `SELECT t.name, COUNT(*) calls, SUM(t.ok = 0) errors FROM tool_calls t JOIN runs r ON r.id = t.run_id ${scope.sql}
        GROUP BY t.name HAVING calls >= ${FAILING.minCalls} AND errors >= calls * ${FAILING.share} ORDER BY errors * 1.0 / calls DESC LIMIT 4`,
      scope.params,
    ),
  };
}
