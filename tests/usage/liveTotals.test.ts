import { afterEach, beforeEach, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runDetail, runsPage } from '../../src/usage/queries/runs.js';
import { SQLiteRecorder } from '../../src/usage/sqlite.js';

const T0 = 1_754_000_000_000;
let dir: string;
let rec: SQLiteRecorder;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-live-'));
  rec = new SQLiteRecorder({ file: path.join(dir, 'usage.db'), now: () => T0 });
});
afterEach(async () => {
  await rec.close();
  await fs.rm(dir, { recursive: true, force: true });
});

const start = (startedAt = T0) =>
  rec.startRun({ host: 'github.com', owner: 'acme', repo: 'web', surface: 'app', flow: 'review', trigger: 'pull_request.opened', provider: 'anthropic', model: 'm', startedAt });
const turn = (id: string, idx: number, [inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens]: number[], phase = 'main') =>
  rec.recordTurn(id, { phase, idx, startedAt: T0, latencyMs: 1, stopReason: 'end', usage: { inputTokens: inputTokens ?? 0, outputTokens: outputTokens ?? 0, cacheReadTokens, cacheWriteTokens } });
const end = (id: string) => rec.endRun(id, { endedAt: T0 + 9, status: 'ok', iterations: 7, usage: { inputTokens: 700, outputTokens: 70 }, usd: 0.5, usdUncached: 1 });
const totals = (id: string) => {
  const run = runDetail(rec.database, id)?.run;
  const get = (key: string): unknown => (typeof run === 'object' && run !== null ? Reflect.get(run, key) : undefined);
  return ['input_tokens', 'output_tokens', 'cache_read', 'cache_write', 'iterations'].map(get);
};

it('a run in progress counts the turns it has finished', async () => {
  const [id, other] = [await start(), await start()];
  expect(totals(id)).toEqual([0, 0, 0, 0, 0]);
  await turn(id, 1, [10, 1, 100, 1000]);
  await turn(other, 1, [5, 5, 5, 5]);
  expect(totals(id)).toEqual([10, 1, 100, 1000, 1]);
  await turn(id, 2, [20, 2]);
  await turn(id, 1, [30, 3], 'verify');
  expect(totals(id)).toEqual([60, 6, 100, 1000, 3]);
});

it('a turn recorded twice counts once, as it was last', async () => {
  const id = await start();
  await turn(id, 1, [10, 1]);
  await turn(id, 1, [12, 2]);
  expect(totals(id)).toEqual([12, 2, 0, 0, 1]);
});

it('the end has the last word, also over a turn that comes in after it', async () => {
  const id = await start();
  await turn(id, 1, [10, 1]);
  await end(id);
  expect(totals(id)).toEqual([700, 70, 0, 0, 7]);
  await turn(id, 2, [1, 1]);
  expect(totals(id)).toEqual([700, 70, 0, 0, 7]);
});

it('a run that failed before it could add up keeps what it had counted', async () => {
  const id = await start();
  await turn(id, 1, [10, 1, 100, 1000]);
  await rec.endRun(id, { endedAt: T0 + 9, status: 'failed', iterations: 0, usage: { inputTokens: 0, outputTokens: 0 }, usd: 0, usdUncached: 0, error: 'provider down' });
  expect(totals(id)).toEqual([10, 1, 100, 1000, 1]);
});

it('a run in progress sorts by what it used so far', async () => {
  const [busy, done] = [await start(T0), await start(T0 + 1)];
  await end(done);
  await turn(busy, 1, [5000, 1]);
  expect(runsPage(rec.database, {}, { sort: 'tokens' }, T0 + 10).rows.map((r) => r.id)).toEqual([busy, done]);
});
