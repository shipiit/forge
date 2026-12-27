import { describe, expect, it } from 'vitest';
import { apiQuery, clearFilter, DEFAULTS, readFilters, withFilters } from '../../web/src/dashboard/lib/filters.js';
import { bucketsFor, niceMax, pivot, slotsFor, type SeriesRow } from '../../web/src/dashboard/lib/series.js';
import { fileUrl, safeUrl, targetUrl } from '../../web/src/dashboard/lib/links.js';
import { basePath, tokenFromHash } from '../../web/src/dashboard/lib/address.js';
import { fmtMs, fmtUsd, shortModel } from '../../web/src/lib/format.js';
import { cacheShare, change, successRate } from '../../web/src/dashboard/lib/measure.js';
import { phaseName, readTranscript, timeline, tokensOf } from '../../web/src/dashboard/lib/run.js';

const row = (bucket: string, key: string | null, usd: number): SeriesRow => ({ bucket, key, usd, runs: 1, ok: 1, failed: 0, skipped: 0, tokens: 0, usd_uncached: usd });
const NOW = Date.UTC(2026, 5, 15, 12);

describe('filters live in the address', () => {
  it('survive a round trip, and a plain view has a plain address', () => {
    const f = { ...DEFAULTS, days: 7, repo: 'acme/web', q: 'a&b' };
    const search = withFilters(new URLSearchParams('sort=cost&page=3'), f);
    expect(readFilters(search)).toEqual(f);
    expect(search.get('sort')).toBe('cost');
    expect(search.has('page')).toBe(false);
    expect(withFilters(new URLSearchParams(), DEFAULTS).toString()).toBe('');
  });
  it.each([['days=abc', 30], ['days=-1', 30], ['days=0', 0], ['days=90', 90], ['', 30]])('read %j as %i days', (q, days) => {
    expect(readFilters(new URLSearchParams(q)).days).toBe(days);
  });
  it('clear one at a time', () => {
    expect(clearFilter({ ...DEFAULTS, repo: 'a/b', flow: 'fix' }, 'repo')).toEqual({ ...DEFAULTS, flow: 'fix' });
  });
  it('ask the server only for what is set, in the reader\'s time zone', () => {
    expect(apiQuery({ ...DEFAULTS, repo: 'a/b' }, -330)).toEqual({ days: 30, repo: 'a/b', tz: 330 });
  });
});

describe('time buckets', () => {
  it('include the days on which nothing happened', () => {
    const days = bucketsFor([row('2026-06-15', null, 1)], 7, NOW, 0);
    expect(days).toHaveLength(8);
    expect(days[0]).toBe('2026-06-08');
    expect(days.at(-1)).toBe('2026-06-15');
  });
  it('are hours for a day', () => {
    const hours = bucketsFor([], 1, NOW, 0);
    expect(hours).toHaveLength(25);
    expect(hours.at(-1)).toBe('2026-06-15T12');
  });
  it('start at the first run when the range is everything', () => {
    expect(bucketsFor([row('2026-06-13', null, 1)], 0, NOW, 0)).toEqual(['2026-06-13', '2026-06-14', '2026-06-15']);
    expect(bucketsFor([], 0, NOW, 0)).toEqual(['2026-06-15']);
  });
  it('end on the reader\'s today', () => {
    expect(bucketsFor([], 7, Date.UTC(2026, 5, 15, 23), 120).at(-1)).toBe('2026-06-16');
  });
});

describe('splitting a total', () => {
  const rows = ['a', 'b', 'c', 'd'].map((k, i) => row('2026-06-15', k, 10 - i));
  it('never loses any of it: what does not fit is Other', () => {
    const out = pivot(rows, ['2026-06-14', '2026-06-15'], 'usd', 2);
    expect(out.map((s) => [s.key, s.total])).toEqual([['a', 10], ['b', 9], ['Other', 15]]);
    expect(out[0]?.values).toEqual([0, 10]);
  });
  it('has no Other when everything fits, not even for one more', () => {
    expect(pivot(rows, ['2026-06-15'], 'usd', 3).map((s) => s.key)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('merges long ranges into weeks without changing the total', () => {
    const days = bucketsFor([row('2026-01-01', 'a', 1)], 0, NOW, 0);
    expect(days.length).toBeLessThan(40);
    const out = pivot([row('2026-01-01', 'a', 1), row('2026-01-03', 'a', 2), row('2026-06-15', 'a', 4)], days, 'usd');
    expect(out[0]?.values.reduce((x, y) => x + y, 0)).toBe(7);
  });
  it('keeps a colour with its name when the others change', () => {
    const seen = new Map<string, number>();
    expect(slotsFor(['a', 'b', 'c'], seen)).toEqual([0, 1, 2]);
    expect(slotsFor(['c', 'x'], seen)).toEqual([2, 0]);
    // Both had the first colour. The one that had it first keeps it.
    expect(slotsFor(['a', 'x'], seen)).toEqual([0, 1]);
  });
  it.each([[0, 1], [0.013, 0.015], [7, 8], [21, 25], [100, 100], [101, 125]])('scales an axis for %d up to %d', (max, top) => {
    expect(niceMax(max)).toBeCloseTo(top);
  });
  it.each([[0, 2], [1, 2], [3, 4], [11, 20], [21, 40], [75, 80], [101, 200]])('counts %d on an axis up to %d, with a whole number in the middle', (max, top) => {
    expect(niceMax(max, true)).toBe(top);
    expect(Number.isInteger(top / 2)).toBe(true);
  });
});

describe('links out of stored data', () => {
  it.each(['javascript:alert(1)', 'data:text/html,x', 'http://github.com/a', '//evil.example', '', null, undefined])('refuses %j', (url) => {
    expect(safeUrl(url)).toBeUndefined();
  });
  it('allows https', () => {
    expect(safeUrl('https://github.com/a/b/pull/1')).toBe('https://github.com/a/b/pull/1');
  });
  it('point at the file, escaped, on the host the run was on', () => {
    expect(fileUrl({ owner: 'a', repo: 'b', file: 'src/x y#.ts', line: 9, start_line: 4, result_url: 'https://ghe.corp/a/b/pull/1' })).toBe('https://ghe.corp/a/b/blob/HEAD/src/x%20y%23.ts#L4-L9');
    expect(fileUrl({ owner: 'a', repo: 'b', file: 'x', line: null, start_line: null, result_url: null })).toBe('https://github.com/a/b/blob/HEAD/x');
    // A path is whatever the model asked for. It can only ever be a path.
    for (const file of ['javascript:alert(1)', '//evil.example', 'data:text/html,<script>']) {
      const url = fileUrl({ owner: 'a', repo: 'b', file, line: null, start_line: null, result_url: 'javascript:alert(1)' });
      expect(new URL(url).origin).toBe('https://github.com');
      expect(url).not.toContain('<');
    }
  });
});

describe('the pull request or issue a run worked on', () => {
  const run = { host: 'github.com', owner: 'acme', repo: 'web', pr_number: null, issue_number: null };
  it('opens on the host the run was on', () => {
    expect(targetUrl({ ...run, pr_number: 42 })).toBe('https://github.com/acme/web/pull/42');
    expect(targetUrl({ ...run, issue_number: 7 })).toBe('https://github.com/acme/web/issues/7');
    expect(targetUrl({ ...run, host: 'ghe.corp', pr_number: 1, issue_number: 1 })).toBe('https://ghe.corp/acme/web/pull/1');
  });
  it('has no address when there is no number, or the run was on somebody\'s own machine', () => {
    expect(targetUrl(run)).toBeUndefined();
    expect(targetUrl({ ...run, host: 'local', pr_number: 3 })).toBeUndefined();
    expect(targetUrl({ ...run, host: 'evil.example/x?', pr_number: 3 })).toBeUndefined();
  });
});

describe('where the page is served', () => {
  it.each([['/usage/', '/usage'], ['/', ''], ['/__FORGE_BASE__/', ''], [null, '']])('%j', (stamped, base) => {
    expect(basePath(stamped)).toBe(base);
  });
  it('takes a token out of the fragment and nothing else', () => {
    expect(tokenFromHash('#token=abc-_1')).toBe('abc-_1');
    expect(tokenFromHash('#section')).toBeUndefined();
    expect(tokenFromHash('')).toBeUndefined();
  });
});

describe('measures', () => {
  it.each([[0, '$0.00'], [1.5, '$1.50'], [1234.5, '$1,234.50'], [0.004, '$0.0040'], [0.25, '$0.25'], [null, '$0.00']])('write %j as %s', (n, want) => {
    expect(fmtUsd(n)).toBe(want);
  });
  it.each([[59_990, '1m 0s'], [119_900, '2m 0s'], [82_000, '1m 22s'], [7_700, '7.7s']])('never write sixty seconds: %d ms is %s', (ms, want) => {
    expect(fmtMs(ms)).toBe(want);
  });
  it.each([['openai.gpt-oss-120b-1:0', 'gpt-oss-120b-1:0'], ['gpt-4.1', 'gpt-4.1'], ['google.gemma-3', 'gemma-3']])('name the model %s without its route', (id, want) => {
    expect(shortModel(id)).toBe(want);
  });
  it('do not count a skipped run as a failure', () => {
    expect(successRate({ ok: 9, failed: 1 })).toBeCloseTo(0.9);
    expect(successRate({ ok: 0, failed: 0 })).toBeUndefined();
  });
  it('count what was put in the cache as read, for one run and for all of them', () => {
    expect(cacheShare({ cacheRead: 10, cacheWrite: 88, inputTokens: 2 })).toBeCloseTo(0.1);
    expect(cacheShare({ cacheRead: 0, cacheWrite: 0, inputTokens: 0 })).toBeUndefined();
  });
  it('compare only with a period that had something in it', () => {
    expect(change(12, 10)).toEqual({ pct: 20, dir: 'up' });
    expect(change(5, 10)).toEqual({ pct: 50, dir: 'down' });
    expect(change(5, 0)).toBeUndefined();
    expect(change(undefined, 3)).toBeUndefined();
    expect(change(10.01, 10)).toEqual({ pct: 0, dir: 'flat' });
  });
});

describe('one run', () => {
  it('counts what it put in the cache as read: the model read that too', () => {
    expect(tokensOf({ input_tokens: 2, output_tokens: 4, cache_read: 10, cache_write: 4621 })).toEqual({ read: 4633, written: 4, total: 4637 });
    expect(tokensOf({ input_tokens: 0, output_tokens: 0, cache_read: 0, cache_write: 0 }).total).toBe(0);
  });
  const turn = (phase: string, idx: number, started_at: number, latency_ms: number) => ({ phase, idx, started_at, latency_ms, input_tokens: 1, output_tokens: 1, cache_read: 0, cache_write: 0, stop_reason: 'end', retries: 0 });
  it('is laid out in the order it happened, with each turn\'s tools', () => {
    const out = timeline([turn('verify', 1, 3000, 1000), turn('main', 1, 0, 2000)], [{ phase: 'main', turn_idx: 1, name: 'grep', duration_ms: 5, ok: 1, error: null, args_preview: null, output_bytes: 1 }]);
    expect(out.map((t) => [t.phase, t.left, t.width, t.tools.length])).toEqual([['main', 0, 50, 1], ['verify', 75, 25, 0]]);
  });
  it('without turns is empty, and with one instant turn is still visible', () => {
    expect(timeline([], [])).toEqual([]);
    expect(timeline([turn('main', 1, 5, 0)], [])[0]?.width).toBeGreaterThan(0);
  });
  it.each([['not json'], ['{}'], ['[1,2]'], ['']])('falls back to text for a transcript it cannot read: %j', (raw) => {
    expect(readTranscript(raw)).toBeUndefined();
  });
  it('reads both the plain and the segmented form', () => {
    const messages = [{ role: 'user', content: 'hi' }, { role: 'assistant', content: [{ type: 'tool_use', name: 'grep', args: { q: 1 } }, { type: 'tool_result', content: 'x', isError: true }] }];
    const want = [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }, { role: 'assistant', parts: [{ type: 'tool_use', name: 'grep', text: '{\n  "q": 1\n}' }, { type: 'tool_result', text: 'x', isError: true }] }];
    expect(readTranscript(JSON.stringify(messages))).toEqual([want]);
    expect(readTranscript(JSON.stringify([{ segment: 1, messages }, { segment: 2, messages: [] }]))).toEqual([want, []]);
  });
});

it.each([['main', 'Work'], ['finder', 'Finder'], ['finder#2', 'Finder #2'], ['verify#2', 'Verify #2'], ['sub0.1', 'sub0.1'], ['constructor', 'constructor']])('names the part of a run stored as %s', (phase, name) =>
  expect(phaseName(phase)).toBe(name));
