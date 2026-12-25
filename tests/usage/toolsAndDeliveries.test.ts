import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serveUsage } from '../../src/usage/api.js';
import { SQLiteRecorder } from '../../src/usage/sqlite.js';
import type { OutputKind, RunMeta } from '../../src/usage/types.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 5, 15, 12);

let dir: string;
let rec: SQLiteRecorder;
let clock = NOW;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-tools-'));
  rec = new SQLiteRecorder({ file: path.join(dir, 'usage.db'), now: () => clock });
});
afterEach(async () => {
  await rec.close();
  await fs.rm(dir, { recursive: true, force: true });
});

interface Call { name: string; ms?: number; error?: string }
/** One finished run, some days ago, with what it called and what it made. */
async function run(o: { ago?: number; repo?: string; flow?: RunMeta['flow']; actor?: string; usd?: number; calls?: Call[]; made?: OutputKind[] } = {}): Promise<string> {
  clock = NOW - (o.ago ?? 0) * DAY;
  const meta: RunMeta = { startedAt: clock, host: 'github.com', owner: 'acme', repo: o.repo ?? 'web', surface: 'app', flow: o.flow ?? 'fix', trigger: 'push', provider: 'openai', model: 'm', ...(o.actor ? { actor: o.actor } : {}) };
  const id = (await rec.startRun(meta)) ?? '';
  for (const c of o.calls ?? []) {
    await rec.recordTool(id, { phase: 'main', turnIdx: 1, name: c.name, argsPreview: '{}', durationMs: c.ms ?? 10, ok: !c.error, ...(c.error ? { error: c.error } : {}), outputBytes: 100 });
  }
  for (const kind of o.made ?? []) await rec.recordOutput(id, { kind, title: `a ${kind}` });
  await rec.endRun(id, { endedAt: clock + 1000, status: 'ok', iterations: 1, usage: { inputTokens: 1, outputTokens: 1 }, usd: o.usd ?? 0, usdUncached: 0 });
  return id;
}

async function get(url: string) {
  let status = 0;
  let body = '';
  const res = { writeHead: (s: number) => { status = s; return res; }, end: (b?: string) => { body = b ?? ''; return res; } };
  await serveUsage({ db: rec.database, artifactDir: dir, token: 'test-token', now: () => NOW }, { url, headers: { authorization: 'Bearer test-token' } } as unknown as IncomingMessage, res as unknown as ServerResponse);
  return { status, json: JSON.parse(body || 'null') };
}

describe('how the tools behaved', () => {
  it('says what is typical, what is slow, and how much of everything there was', async () => {
    await run({ calls: Array.from({ length: 20 }, (_, i) => ({ name: 'search', ms: (i + 1) * 10 })) });
    await run({ ago: 1, calls: [{ name: 'search', ms: 5000, error: 'boom' }, { name: 'glob', ms: 7 }] });
    const { json } = await get('/api/tools');
    expect(json).toEqual([
      { name: 'search', calls: 21, errors: 1, avg_ms: (2100 + 5000) / 21, total_ms: 7100, p50_ms: 110, p95_ms: 200, max_ms: 5000, bytes: 2100, runs: 2, last_at: NOW },
      { name: 'glob', calls: 1, errors: 0, avg_ms: 7, total_ms: 7, p50_ms: 7, p95_ms: 7, max_ms: 7, bytes: 100, runs: 1, last_at: NOW - DAY },
    ]);
  });

  it('counts only what the filters leave, and nothing when that is nothing', async () => {
    await run({ repo: 'web', calls: [{ name: 'glob' }] });
    await run({ repo: 'api', calls: [{ name: 'glob' }] });
    expect((await get('/api/tools?repo=acme/api')).json[0].calls).toBe(1);
    expect((await get('/api/tools?repo=acme/none')).json).toEqual([]);
  });

  it('counts calls, failures and time per day, where the reader is', async () => {
    await run({ calls: [{ name: 'glob', ms: 5 }, { name: 'glob', ms: 6, error: 'x' }, { name: 'search', ms: 1 }] });
    const { json } = await get('/api/tools/series?days=7');
    expect(json).toEqual([
      { bucket: '2026-06-15', key: 'glob', calls: 2, errors: 1, ms: 11 },
      { bucket: '2026-06-15', key: 'search', calls: 1, errors: 0, ms: 1 },
    ]);
    expect((await get('/api/tools/series?days=7&tz=780')).json[0].bucket).toBe('2026-06-16');
    expect((await get('/api/tools/series?days=1')).json[0].bucket).toBe('2026-06-15T12');
  });

  it('puts the same failure together, most frequent first, with the last run it hit', async () => {
    await run({ ago: 2, calls: [{ name: 'run_bash', error: 'exit 1' }, { name: 'glob', error: 'bad pattern' }] });
    const last = await run({ calls: [{ name: 'run_bash', error: 'exit 1' }, { name: 'run_bash' }] });
    const { json } = await get('/api/tools/problems');
    expect(json.map((p: { name: string; error: string; n: number }) => [p.name, p.error, p.n])).toEqual([['run_bash', 'exit 1', 2], ['glob', 'bad pattern', 1]]);
    expect(json[0]).toMatchObject({ run_id: last, last_at: NOW });
    expect((await get('/api/tools/problems?name=glob')).json).toHaveLength(1);
    expect((await get('/api/tools/problems?limit=1')).json).toHaveLength(1);
  });

  it('says which work one tool is used for', async () => {
    await run({ flow: 'fix', calls: [{ name: 'glob' }, { name: 'glob', error: 'x' }] });
    await run({ flow: 'review', calls: [{ name: 'glob' }, { name: 'search' }] });
    expect((await get('/api/tools/uses?name=glob')).json).toEqual([{ key: 'fix', calls: 2, errors: 1 }, { key: 'review', calls: 1, errors: 0 }]);
    expect((await get('/api/tools/uses')).status).toBe(400);
  });
});

describe('what was delivered', () => {
  it('is summed up, with the cost of the runs that delivered', async () => {
    await run({ usd: 2, actor: 'ann', made: ['commit', 'pull_request'] });
    await run({ usd: 1, repo: 'api', actor: 'bo', made: ['commit'] });
    await run({ usd: 9, made: [] });
    expect((await get('/api/outputs/summary')).json).toEqual({ total: 3, runs: 2, repos: 2, people: 2, usd: 3 });
  });

  it('is all zeros when there was nothing, and can be asked of the period before', async () => {
    await run({ ago: 10, usd: 1, made: ['commit'] });
    expect((await get('/api/outputs/summary?days=7')).json).toEqual({ total: 0, runs: 0, repos: 0, people: 0, usd: 0 });
    expect((await get('/api/outputs/summary?days=7&shift=7')).json).toMatchObject({ total: 1, usd: 1 });
  });

  it('is counted per day and kind', async () => {
    await run({ made: ['commit', 'commit', 'issue'] });
    await run({ ago: 1, made: ['commit'] });
    expect((await get('/api/outputs/series?days=7')).json).toEqual([
      { bucket: '2026-06-14', key: 'commit', n: 1 },
      { bucket: '2026-06-15', key: 'commit', n: 2 },
      { bucket: '2026-06-15', key: 'issue', n: 1 },
    ]);
  });

  it('is grouped by a dimension that is one, and by no other', async () => {
    await run({ made: ['commit', 'issue'], flow: 'fix' });
    await run({ repo: 'api', made: ['commit'], flow: 'steward' });
    expect((await get('/api/outputs/groups?by=repository')).json).toEqual([{ key: 'acme/web', n: 2 }, { key: 'acme/api', n: 1 }]);
    expect((await get('/api/outputs/groups?by=flow')).json[0]).toEqual({ key: 'fix', n: 2 });
    expect((await get('/api/outputs/groups?by=usd)--')).status).toBe(400);
  });

  it('leaves out work nobody is named for when it is grouped by person', async () => {
    await run({ made: ['commit'] });
    expect((await get('/api/outputs/groups?by=actor')).json).toEqual([]);
  });
});
