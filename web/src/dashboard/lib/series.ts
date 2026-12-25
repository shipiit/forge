/** Turning rows into something a chart can draw without lying. */

export interface Counted {
  /** `2026-06-15`, or `2026-06-15T09` for hours. */
  bucket: string;
  key: string | null;
}
export interface SeriesRow extends Counted {
  runs: number;
  ok: number;
  failed: number;
  skipped: number;
  usd: number;
  usd_uncached: number;
  tokens: number;
}
export type Measure = 'usd' | 'runs' | 'tokens' | 'failed' | 'ok' | 'skipped';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** More bars than this and none of them can be read. */
const MAX_BARS = 100;

const isHourly = (days: number): boolean => days > 0 && days <= 2;

/** Every bucket in the range, also those in which nothing happened. Long ranges are weeks, named by their first day. */
export function bucketsFor(rows: ReadonlyArray<Pick<Counted, 'bucket'>>, days: number, now: number, tzMinutes: number): string[] {
  const here = now + tzMinutes * 60_000;
  if (isHourly(days)) {
    return Array.from({ length: days * 24 + 1 }, (_, i) => new Date(here - (days * 24 - i) * HOUR).toISOString().slice(0, 13));
  }
  const today = Date.parse(new Date(here).toISOString().slice(0, 10));
  const first = days > 0 ? today - days * DAY : Math.min(today, ...rows.map((r) => Date.parse(r.bucket)));
  const count = Math.round((today - first) / DAY) + 1;
  const step = count > MAX_BARS ? 7 : 1;
  return Array.from({ length: Math.ceil(count / step) }, (_, i) => new Date(first + i * step * DAY).toISOString().slice(0, 10));
}

export interface Series {
  key: string;
  values: number[];
  total: number;
}

export const OTHER = 'Other';

/** One series per key, largest first. What does not fit is added up as Other, so the parts always make the whole. */
export function pivot<M extends string>(rows: ReadonlyArray<Counted & Record<M, number>>, buckets: readonly string[], measure: M, top = 5): Series[] {
  const byKey = new Map<string, Series>();
  for (const r of rows) {
    const key = r.key ?? '';
    const series = byKey.get(key) ?? { key, values: buckets.map(() => 0), total: 0 };
    // The last bucket that starts at or before the row: a week holds seven days.
    const at = Math.max(0, buckets.filter((b) => b <= r.bucket).length - 1);
    const value = Number(r[measure]);
    series.values[at] = (series.values[at] ?? 0) + value;
    series.total += value;
    byKey.set(key, series);
  }
  const sorted = [...byKey.values()].sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
  // Folding a single series away would hide a name and save nothing.
  if (sorted.length <= top + 1) return sorted;
  const rest = sorted.slice(top);
  return [
    ...sorted.slice(0, top),
    { key: OTHER, values: buckets.map((_, i) => rest.reduce((n, s) => n + (s.values[i] ?? 0), 0)), total: rest.reduce((n, s) => n + s.total, 0) },
  ];
}

/** A colour slot per name. A name keeps its slot when a filter changes who else is there. */
export function slotsFor(keys: readonly string[], seen: Map<string, number>): number[] {
  const taken = new Set<number>();
  for (const k of keys) {
    const slot = seen.get(k);
    if (slot === undefined) continue;
    if (taken.has(slot)) seen.delete(k);
    else taken.add(slot);
  }
  return keys.map((k) => {
    let slot = seen.get(k);
    if (slot === undefined) {
      slot = 0;
      while (taken.has(slot)) slot++;
      taken.add(slot);
      seen.set(k, slot);
    }
    return slot;
  });
}

/** A round number at or a little above the largest value. For things that are counted, its half is a whole number too. */
export function niceMax(max: number, counted = false): number {
  if (counted && max <= 2) return 2;
  if (!(max > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  const step = (counted && max <= 10 ? [2, 4, 6, 8, 10] : counted ? [1, 2, 4, 6, 8, 10] : [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]).find((s) => s * power >= max * (1 - 1e-9)) ?? 10;
  return step * power;
}
