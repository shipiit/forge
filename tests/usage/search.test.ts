import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { csv } from '../../src/usage/csv.js';
import { DAY, HOUR, NOW, usageServer } from '../helpers/usageServer.js';

let s: Awaited<ReturnType<typeof usageServer>>;
beforeEach(async () => {
  s = await usageServer();
});
afterEach(() => s.close());
const finding = (over: object = {}) => ({ file: 'a.ts', line: 2, lens: 'security', severity: 'low', title: 't', ...over });

describe('the same filters mean the same thing everywhere', () => {
  beforeEach(async () => {
    await s.run({ owner: 'acme', repo: 'web', prNumber: 12, actor: 'ann' }, { usd: 3 });
    await s.run({ owner: 'other', repo: 'web', prNumber: 120, actor: '100%' }, { usd: 5, status: 'failed', error: 'boom' });
  });

  it('applies the search box to totals and charts, not only to the list', async () => {
    expect((await s.get('/api/summary?q=ann')).json).toMatchObject({ runs: 1, usd: 3 });
    expect((await s.get('/api/series?q=ann')).json).toMatchObject([{ runs: 1, usd: 3 }]);
    expect((await s.get('/api/runs/search?q=ann')).json.total).toBe(1);
  });

  it('finds a pull request by its number, and exactly that one', async () => {
    expect((await s.get('/api/runs/search?q=%2312')).json.rows.map((r: { actor: string }) => r.actor)).toEqual(['ann']);
    expect((await s.get('/api/summary?pr=120')).json.runs).toBe(1);
  });

  it('takes a percent sign as a percent sign', async () => {
    expect((await s.get('/api/summary?q=%25')).json.runs).toBe(1);
  });

  it('keeps two repositories of one name apart', async () => {
    const rows = (await s.get('/api/breakdown?by=repository')).json;
    expect(rows.map((r: { key: string }) => r.key)).toEqual(['other/web', 'acme/web']);
  });

  it('finds a run by the short id the page shows', async () => {
    const id = await s.run({ actor: 'zed' });
    expect((await s.get(`/api/runs/search?q=run_${id.slice(-8)}`)).json.rows[0].id).toBe(id);
  });
});

describe('a page of runs', () => {
  it('counts tokens put in the cache, in the order and in every total', async () => {
    const usage = (cacheWriteTokens: number, inputTokens: number) => ({ usage: { inputTokens, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens } });
    await s.run({ actor: 'cached' }, usage(4621, 2));
    await s.run({ actor: 'plain' }, usage(0, 900));
    expect((await s.get('/api/runs/search?sort=tokens')).json.rows.map((r: { actor: string }) => r.actor)).toEqual(['cached', 'plain']);
    expect((await s.get('/api/breakdown?by=actor')).json.map((r: { key: string; tokens: number }) => [r.key, r.tokens]).sort()).toEqual([['cached', 4627], ['plain', 904]]);
    expect((await s.get('/api/series')).json.reduce((n: number, r: { tokens: number }) => n + r.tokens, 0)).toBe(5531);
  });

  it('sorts the whole set before it cuts a page, and says how many there are', async () => {
    for (const usd of [1, 9, 4, 7]) await s.run({}, { usd });
    const page = async (extra: string) => (await s.get(`/api/runs/search?limit=2${extra}`)).json;
    expect((await page('&sort=cost')).rows.map((r: { usd: number }) => r.usd)).toEqual([9, 7]);
    expect((await page('&sort=cost&offset=2')).rows.map((r: { usd: number }) => r.usd)).toEqual([4, 1]);
    expect((await page('&sort=cost&dir=asc')).rows.map((r: { usd: number }) => r.usd)).toEqual([1, 4]);
    expect((await page('')).total).toBe(4);
  });
});

describe('findings', () => {
  beforeEach(async () => {
    const id = await s.run();
    await s.rec.recordFindings(id, [finding(), finding({ severity: 'critical', category: 'CWE-89' }), finding({ severity: 'high', file: 'b.ts', preExisting: true })]);
  });

  it('puts the worst first across all pages', async () => {
    const { rows, total } = (await s.get('/api/findings/search?sort=severity&limit=2')).json;
    expect(rows.map((r: { severity: string }) => r.severity)).toEqual(['critical', 'high']);
    expect(total).toBe(3);
  });

  it('filters by severity, lens, rule, file and whether it is new', async () => {
    const total = async (q: string) => (await s.get(`/api/findings/search?${q}`)).json.total;
    expect(await total('severity=high')).toBe(1);
    expect(await total('category=CWE-89')).toBe(1);
    expect(await total('file=b.ts')).toBe(1);
    expect(await total('lens=bugs')).toBe(0);
    expect(await total('fresh=1')).toBe(2);
  });

  it('counts rules and files over everything, not over the page', async () => {
    expect((await s.get('/api/findings/groups?by=file')).json).toMatchObject([{ key: 'a.ts', n: 2 }, { key: 'b.ts', n: 1 }]);
    expect((await s.get('/api/findings/groups?by=password')).status).toBe(400);
  });
});

describe('spend over time', () => {
  it('splits by a dimension, by hour for a day and by day for longer', async () => {
    await s.run({ model: 'a', startedAt: NOW - HOUR }, { usd: 1 });
    await s.run({ model: 'b', startedAt: NOW - 3 * DAY }, { usd: 2 });
    expect((await s.get('/api/series?by=model&days=1')).json).toMatchObject([{ bucket: '2026-06-15T11', key: 'a', usd: 1 }]);
    expect((await s.get('/api/series?by=model&days=30')).json).toMatchObject([{ bucket: '2026-06-12', key: 'b' }, { bucket: '2026-06-15', key: 'a' }]);
  });

  it('counts days where the reader is', async () => {
    await s.run({ startedAt: Date.UTC(2026, 5, 14, 23, 30) });
    expect((await s.get('/api/series?days=30&tz=120')).json[0].bucket).toBe('2026-06-15');
    expect((await s.get('/api/series?tz=99999')).status).toBe(400);
  });
});

describe('what needs somebody', () => {
  it('is empty when all is well', async () => {
    await s.run();
    expect((await s.get('/api/attention')).json).toEqual({ failures: [], stuck: [], critical: [], criticalTotal: 0, tools: [] });
  });

  it('groups failures by cause, and names runs that never ended', async () => {
    await s.run({}, { status: 'failed', error: 'rate limited' });
    const last = await s.run({ startedAt: NOW - 60_000 }, { status: 'failed', error: 'rate limited' });
    const stuck = await s.run({ startedAt: NOW - 5 * HOUR }, null);
    await s.run({ startedAt: NOW - 60_000 }, null);
    await s.rec.recordFindings(last, [finding({ severity: 'critical' }), finding({ severity: 'critical', preExisting: true })]);
    for (let i = 0; i < 12; i++) await s.rec.recordTool(last, { turnIdx: 1, name: 'bash', durationMs: 1, ok: i > 4 });
    const out = (await s.get('/api/attention')).json;
    expect(out.failures).toMatchObject([{ error: 'rate limited', n: 2, run_id: last }]);
    expect(out.stuck.map((r: { id: string }) => r.id)).toEqual([stuck]);
    expect(out.criticalTotal).toBe(1);
    expect(out.tools).toMatchObject([{ name: 'bash', calls: 12, errors: 5 }]);
  });
});

describe('taking data away as a file', () => {
  it('cannot smuggle a formula into a spreadsheet', () => {
    expect(csv([{ a: '=1+1', b: 'x,"y"' }, { a: '-2', b: null }, { a: -2, b: '@x' }], ['a', 'b'])).toBe('a,b\r\n\'=1+1,"x,""y"""\r\n\'-2,\r\n-2,\'@x\r\n');
  });

  it('has the filtered runs and findings', async () => {
    const id = await s.run({ actor: 'ann' });
    await s.run({ actor: 'bob' });
    await s.rec.recordFindings(id, [finding({ title: 'XSS' })]);
    const res = await s.raw('GET', '/api/export/runs.csv?q=ann', { authorization: 'Bearer shared-token-for-scripts' });
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment/);
    expect(res.text.trim().split('\r\n')).toHaveLength(2);
    expect((await s.raw('GET', '/api/export/findings.csv', { authorization: 'Bearer shared-token-for-scripts' })).text).toContain('XSS');
  });
});

it('lists what was delivered, a page at a time', async () => {
  const id = await s.run();
  for (const kind of ['commit', 'commit', 'issue'] as const) await s.rec.recordOutput(id, { kind, ref: 'x' });
  expect((await s.get('/api/outputs/search?kind=commit&limit=1')).json).toMatchObject({ total: 2, rows: [{ kind: 'commit' }] });
  expect((await s.get('/api/outputs/kinds')).json).toEqual([{ kind: 'commit', n: 2 }, { kind: 'issue', n: 1 }]);
});
