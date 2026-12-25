import { describe, expect, it } from 'vitest';
import { byDay } from '../../web/src/dashboard/lib/days.js';
import { matching, startingWith, stepTo } from '../../web/src/dashboard/lib/options.js';
import { pivot } from '../../web/src/dashboard/lib/series.js';
import { aboutTool, failsMost, sortTools, speedScale, takesLongest } from '../../web/src/dashboard/lib/tools.js';
import { fmtBytes, fmtMs, fmtTime } from '../../web/src/lib/format.js';
import type { Tool } from '../../web/src/dashboard/types.js';

const options = ['acme/web-app', 'acme/api', 'Zed'].map((value) => ({ value, name: value }));

describe('choosing from a list', () => {
  it('finds every word that was typed, in any order and case', () => {
    expect(matching(options, ' WEB acme ').map((o) => o.value)).toEqual(['acme/web-app']);
    expect(matching(options, '')).toHaveLength(3);
    expect(matching(options, 'nothing')).toEqual([]);
  });
  it.each<[string, number, number, number | undefined]>([
    ['ArrowDown', 0, 3, 1], ['ArrowDown', 2, 3, 0], ['ArrowUp', 0, 3, 2], ['Home', 2, 3, 0], ['End', 0, 3, 2], ['a', 0, 3, undefined], ['ArrowDown', 0, 0, undefined],
  ])('%s at %i of %i goes to %s', (key, at, count, to) => expect(stepTo(key, at, count)).toBe(to));
  it('goes to the next one that starts with a letter, and round again', () => {
    expect(startingWith(options, 'a', 0)).toBe(1);
    expect(startingWith(options, 'A', 1)).toBe(0);
    expect(startingWith(options, 'z', 0)).toBe(2);
    expect(startingWith(options, 'q', 0)).toBeUndefined();
  });
});

describe('a feed by day', () => {
  const now = Date.UTC(2026, 5, 15, 12);
  const rows = [now, now - 3_600_000, now - 86_400_000, now - 5 * 86_400_000, Date.UTC(2025, 11, 31, 9)].map((created_at) => ({ created_at }));
  it('names the days people have names for, and the year when it is another one', () => {
    expect(byDay(rows, now, 0).map((d) => [d.name, d.rows.length])).toEqual([['Today', 2], ['Yesterday', 1], ['Wednesday, June 10', 1], ['Wednesday, December 31, 2025', 1]]);
  });
  it('is the reader\'s day', () => expect(byDay([{ created_at: Date.UTC(2026, 5, 14, 23) }], now, -120)[0]?.name).toBe('Today'));
  it('is empty when nothing happened', () => expect(byDay([], now, 0)).toEqual([]));
});

const tool = (name: string, over: Partial<Tool> = {}): Tool => ({ name, calls: 100, errors: 0, avg_ms: 10, total_ms: 1000, p50_ms: 10, p95_ms: 20, max_ms: 30, bytes: 0, runs: 1, last_at: 0, ...over });

describe('tools', () => {
  it('say what they are for, also those from another system', () => {
    expect(aboutTool('edit_file').kind).toBe('change');
    expect(aboutTool('run_bash').kind).toBe('run');
    expect(aboutTool('mcp__linear__get_issue')).toEqual({ name: 'get_issue', kind: 'connected', about: 'From the linear server' });
    expect(aboutTool('something_new')).toEqual({ name: 'something_new', kind: 'other', about: '' });
    expect(aboutTool('constructor').kind).toBe('other');
  });
  it('are only called unreliable after enough calls to say so', () => {
    expect(failsMost([tool('a', { errors: 5 }), tool('b', { calls: 1, errors: 1 }), tool('c', { errors: 9 })])?.name).toBe('c');
    expect(failsMost([tool('a')])).toBeUndefined();
    expect(takesLongest([tool('a'), tool('b', { p50_ms: 99 })])?.name).toBe('b');
    expect(takesLongest([])).toBeUndefined();
  });
  it('can be sorted by share of failures, not only their number', () => {
    const rows = [tool('a', { calls: 1000, errors: 10 }), tool('b', { calls: 10, errors: 5 })];
    expect(sortTools(rows, 'errors', 'desc').map((t) => t.name)).toEqual(['b', 'a']);
    expect(sortTools(rows, 'name', 'asc').map((t) => t.name)).toEqual(['a', 'b']);
    expect(sortTools(rows, 'nonsense', 'desc').map((t) => t.name)).toEqual(['a', 'b']);
    expect(rows.map((t) => t.name)).toEqual(['a', 'b']);
  });
  it('are drawn on one scale, on which ten times slower is always the same step', () => {
    const at = speedScale([tool('a', { p95_ms: 10_000 })]);
    expect(at(1)).toBe(0);
    expect(at(0)).toBe(0);
    expect(at(10_000)).toBe(100);
    expect(at(100)).toBeCloseTo(50);
    expect(speedScale([])(5)).toBeLessThanOrEqual(100);
  });
});

it('any count can be split over time, not only what a run has', () => {
  const rows = [{ bucket: '2026-06-15', key: 'commit', n: 2 }, { bucket: '2026-06-15', key: 'issue', n: 1 }];
  expect(pivot(rows, ['2026-06-15'], 'n').map((s) => [s.key, s.total])).toEqual([['commit', 2], ['issue', 1]]);
});

describe('amounts people read', () => {
  it.each([[5_400_000, '1h 30m'], [3_600_000, '1h 0m'], [3_599_000, '59m 59s'], [90_000, '1m 30s']])('%i ms is %s', (ms, want) => expect(fmtMs(ms)).toBe(want));
  it.each([[0, '0 B'], [null, '0 B'], [999, '999 B'], [1500, '1.5 kB'], [2_340_000, '2.3 MB'], [5e9, '5.0 GB']])('%s bytes are %s', (n, want) => expect(fmtBytes(n)).toBe(want));
  it('a time of day, or a dash', () => {
    expect(fmtTime(Date.UTC(2026, 5, 15, 9, 5))).toMatch(/^\d{1,2}:\d5 [AP]M$/);
    expect(fmtTime(null)).toBe('—');
  });
});
