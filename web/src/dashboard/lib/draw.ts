import { OTHER, slotsFor, type Series } from './series';
import type { DrawnSeries } from '../charts/BarChart';

const seen = new Map<string, Map<string, number>>();

/** Results mean the same everywhere, so they have colours of their own. */
const RESULTS: Record<string, string> = { ok: 'rgb(var(--ok))', failed: 'rgb(var(--bad))', skipped: 'rgb(var(--s-other))', running: 'rgb(var(--info))' };
const RESULT_ORDER = ['ok', 'failed', 'running', 'skipped'];

export function drawResults(series: readonly Series[], name: (key: string) => string): DrawnSeries[] {
  return [...series]
    .sort((a, b) => RESULT_ORDER.indexOf(a.key) - RESULT_ORDER.indexOf(b.key))
    .map((s) => ({ ...s, name: name(s.key), color: RESULTS[s.key] ?? 'rgb(var(--s-other))' }));
}

/** Names and colours for a split. A name keeps its colour for as long as the page is open. */
export function draw(dimension: string, series: readonly Series[], name: (key: string) => string): DrawnSeries[] {
  const slots = seen.get(dimension) ?? new Map<string, number>();
  seen.set(dimension, slots);
  const named = series.filter((s) => s.key !== OTHER);
  const slot = slotsFor(named.map((s) => s.key), slots);
  return series.map((s) => {
    const i = named.indexOf(s);
    return { ...s, name: s.key === OTHER ? 'Other' : s.key ? name(s.key) : 'All', color: i < 0 ? 'rgb(var(--s-other))' : `rgb(var(--s${(slot[i] ?? 0) % 6}))` };
  });
}
