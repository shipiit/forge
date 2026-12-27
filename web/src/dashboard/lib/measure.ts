/** Of the runs that ran. A skipped run declined to start; it neither worked nor failed. */
export function successRate({ ok, failed }: { ok: number; failed: number }): number | undefined {
  return ok + failed > 0 ? ok / (ok + failed) : undefined;
}

export interface Change {
  pct: number;
  dir: 'up' | 'down' | 'flat';
}

/** Against the period before. Undefined when that had nothing in it: growth from zero has no percentage. */
export function change(now: number | undefined, before: number | undefined): Change | undefined {
  if (now === undefined || !before) return undefined;
  const pct = Math.round(((now - before) / before) * 100);
  return pct === 0 ? { pct: 0, dir: 'flat' } : { pct: Math.abs(pct), dir: pct > 0 ? 'up' : 'down' };
}

/** How much of what the models read came from the cache. Text put in the cache was read on the way in. */
export function cacheShare(of: { cacheRead: number; cacheWrite: number; inputTokens: number }): number | undefined {
  const read = of.cacheRead + of.cacheWrite + of.inputTokens;
  return read ? of.cacheRead / read : undefined;
}
