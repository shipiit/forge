import type { DatabaseSync } from 'node:sqlite';
import { all, bucket, dimension, num, one, where, type Row, type Window } from './window.js';

/** Totals, trends and comparisons. */

export interface Summary {
  runs: number;
  ok: number;
  failed: number;
  skipped: number;
  running: number;
  usd: number;
  usdUncached: number;
  saved: number;
  inputTokens: number;
  outputTokens: number;
  cacheRead: number;
  cacheWrite: number;
  iterations: number;
  toolCalls: number;
  toolErrors: number;
  findings: number;
  medianMs: number;
  p95Ms: number;
}

/** The headline numbers. One row, whatever the window. */
export function summary(db: DatabaseSync, w: Window, now = Date.now()): Summary {
  const { sql, params } = where(w, now);
  const r = one(
    db,
    `SELECT COUNT(*) runs,
            SUM(status='ok') ok,
            SUM(status='failed') failed,
            SUM(status='skipped') skipped,
            SUM(status='running') running,
            SUM(usd) usd, SUM(usd_uncached) usd_uncached,
            SUM(input_tokens) input_tokens, SUM(output_tokens) output_tokens,
            SUM(cache_read) cache_read, SUM(cache_write) cache_write,
            SUM(iterations) iterations
       FROM runs ${sql}`,
    params,
  );

  const scoped = `run_id IN (SELECT id FROM runs ${sql})`;
  const tools = one(db, `SELECT COUNT(*) n, SUM(ok=0) bad FROM tool_calls WHERE ${scoped}`, params);
  const findings = one(db, `SELECT COUNT(*) n FROM findings WHERE ${scoped}`, params);

  return {
    runs: num(r.runs),
    ok: num(r.ok),
    failed: num(r.failed),
    skipped: num(r.skipped),
    running: num(r.running),
    usd: num(r.usd),
    usdUncached: num(r.usd_uncached),
    // What caching saved, which is the number that justifies the feature.
    saved: Math.max(0, num(r.usd_uncached) - num(r.usd)),
    inputTokens: num(r.input_tokens),
    outputTokens: num(r.output_tokens),
    cacheRead: num(r.cache_read),
    cacheWrite: num(r.cache_write),
    iterations: num(r.iterations),
    toolCalls: num(tools.n),
    toolErrors: num(tools.bad),
    findings: num(findings.n),
    ...durations(db, w, now),
  };
}

/**
 * Median and p95 wall-clock, by offset rather than by loading every duration.
 *
 * The average is the wrong statistic here — one 40-minute audit drags it
 * somewhere no run actually was.
 */
export function durations(db: DatabaseSync, w: Window, now = Date.now()): { medianMs: number; p95Ms: number } {
  const { sql, params } = where(w, now);
  const finished = `${sql ? `${sql} AND` : 'WHERE'} ended_at IS NOT NULL`;
  const n = num(one(db, `SELECT COUNT(*) n FROM runs ${finished}`, params).n);
  if (n === 0) return { medianMs: 0, p95Ms: 0 };

  const at = (fraction: number): number => {
    const offset = Math.min(n - 1, Math.floor(n * fraction));
    const row = one(
      db,
      `SELECT ended_at - started_at d FROM runs ${finished} ORDER BY d LIMIT 1 OFFSET ?`,
      [...params, offset],
    );
    return Math.max(0, num(row.d));
  };
  return { medianMs: at(0.5), p95Ms: at(0.95) };
}

/** Cost and volume per day, oldest first — the shape a chart wants. */
export function daily(db: DatabaseSync, w: Window, now = Date.now()): Row[] {
  const { sql, params } = where({ days: 30, ...w }, now);
  return all(
    db,
    `SELECT date(started_at / 1000, 'unixepoch') day,
            COUNT(*) runs, SUM(usd) usd,
            SUM(input_tokens + output_tokens + cache_read + cache_write) tokens,
            SUM(status='failed') failed
       FROM runs ${sql}
      GROUP BY day ORDER BY day`,
    params,
  );
}

const MEASURES = `COUNT(*) runs, SUM(usd) usd, SUM(usd_uncached) usd_uncached,
            SUM(input_tokens + output_tokens + cache_read + cache_write) tokens,
            SUM(status='ok') ok, SUM(status='failed') failed, SUM(status='skipped') skipped`;

/** The same measures over time, optionally split by a dimension. Buckets with no runs are not in it. */
export function series(db: DatabaseSync, by: string | undefined, w: Window, now = Date.now()): Row[] {
  const { sql, params } = where(w, now);
  const key = by ? `COALESCE(${dimension(by)}, 'none')` : 'NULL';
  return all(db, `SELECT ${bucket(w)} bucket, ${key} key, ${MEASURES} FROM runs ${sql} GROUP BY 1, 2 ORDER BY 1, 2`, params);
}

/** Group runs by any one dimension: flow, model, repository, provider, skill. */
export function breakdown(db: DatabaseSync, column: string, w: Window, now = Date.now()): Row[] {
  const by = dimension(column);
  const { sql, params } = where(w, now);
  return all(
    db,
    `SELECT ${by} key, ${MEASURES}, MAX(started_at) last_at
       FROM runs ${sql}
      GROUP BY 1 HAVING key IS NOT NULL ORDER BY usd DESC, runs DESC`,
    params,
  );
}

/** The values the filter dropdowns offer, taken from what actually exists. */
export function facets(db: DatabaseSync, now = Date.now()): Row {
  const distinct = (col: string) =>
    all(db, `SELECT DISTINCT ${col} v FROM runs WHERE ${col} IS NOT NULL ORDER BY v`, []).map((r) => r.v);
  return {
    flows: distinct('flow'),
    skills: distinct('skill'),
    models: distinct('model'),
    actors: distinct('actor'),
    triggers: distinct('trigger'),
    repos: all(db, `SELECT DISTINCT owner || '/' || repo v FROM runs ORDER BY v`, []).map((r) => r.v),
    statuses: distinct('status'),
    now,
  };
}
