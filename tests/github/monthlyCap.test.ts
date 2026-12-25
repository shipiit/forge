import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { mergeConfig } from '../../src/config.js';
import { execute } from '../../src/github/execute.js';
import type { HandlerDeps } from '../../src/github/handlers.js';
import { planWork, type Work } from '../../src/github/plan.js';
import { noopRecorder, SQLiteRecorder } from '../../src/usage/index.js';
import type { RunMeta } from '../../src/usage/types.js';

const NOW = Date.UTC(2026, 4, 20);
const meta = (over: Partial<RunMeta> = {}): RunMeta => ({ host: 'github.com', owner: 'o', repo: 'r', surface: 'app', flow: 'review', trigger: 't', provider: 'fake', model: 'm', startedAt: NOW - 1000, ...over });

async function database(runs: Array<[Partial<RunMeta>, number]>) {
  const db = new SQLiteRecorder({ file: path.join(mkdtempSync(path.join(os.tmpdir(), 'forge-cap-')), 'u.db') });
  for (const [over, usd] of runs) {
    const id = await db.startRun(meta(over));
    await db.endRun(id, { endedAt: NOW, status: 'ok', iterations: 1, usage: { inputTokens: 1, outputTokens: 1 }, usd, usdUncached: usd });
  }
  return db;
}

async function start(caps: Partial<HandlerDeps>, recorder: Parameters<typeof execute>[1]['recorder'], over: Partial<Work> = {}, trigger = 'issue_comment.created') {
  const said: string[] = [];
  const logs: string[] = [];
  let ran = false;
  const deps = { client: { id: 'fake', model: 'm' }, log: (m: string) => logs.push(m), now: () => NOW, octokit: { rest: { issues: { async createComment(p: { body: string }) { said.push(p.body); return { data: { id: 1 } }; } } } }, ...caps } as unknown as HandlerDeps;
  await execute([{ name: 'fix', flow: 'fix', writes: true, owner: 'o', repo: 'r', issueNumber: 5, run: async () => { ran = true; }, ...over }], { surface: 'app', trigger, log: (m) => logs.push(m), depsFor: async () => deps, recorder });
  return { ran, said, logs };
}

describe('a monthly spend cap', () => {
  it('lets work start below it and holds it at it', async () => {
    const db = await database([[{}, 6], [{}, 4]]);
    expect((await start({ spendCapPerMonthUsd: 11 }, db)).ran).toBe(true);
    const held = await start({ spendCapPerMonthUsd: 10 }, db);
    expect(held.ran).toBe(false);
    expect(held.said.join()).toMatch(/monthly.*1 June/s);
    expect(held.said.join()).not.toContain('$');
  });
  it('counts this repository this month, and nothing else', async () => {
    const db = await database([[{ repo: 'other' }, 50], [{ startedAt: Date.UTC(2026, 3, 30) }, 50], [{}, 1]]);
    expect((await start({ spendCapPerMonthUsd: 10 }, db)).ran).toBe(true);
  });
  it('counts every repository for the cap of the whole server', async () => {
    const db = await database([[{ repo: 'other' }, 50]]);
    expect((await start({ serverCapPerMonthUsd: 40 }, db)).ran).toBe(false);
  });
  it('speaks only when somebody asked', async () => {
    const db = await database([[{}, 50]]);
    const held = await start({ spendCapPerMonthUsd: 10 }, db, {}, 'pull_request.synchronize');
    expect(held.ran).toBe(false);
    expect(held.said).toEqual([]);
  });
  it('never holds work that costs nothing', async () => {
    const db = await database([[{}, 50]]);
    expect((await start({ spendCapPerMonthUsd: 10 }, db, { free: true })).ran).toBe(true);
  });
  it('says that it cannot count without the usage database', async () => {
    const t = await start({ spendCapPerMonthUsd: 10 }, noopRecorder);
    expect(t.ran).toBe(true);
    expect(t.logs.join()).toMatch(/FORGE_USAGE/);
  });
  it('comes from agent.yml', () => {
    expect(mergeConfig({ spend_cap_per_month_usd: 25 }).spendCapPerMonthUsd).toBe(25);
    expect(mergeConfig({ spend_cap_per_month_usd: -1 }).spendCapPerMonthUsd).toBe(Infinity);
  });
  it('knows which work costs nothing', () => {
    const plan = (event: string, payload: object) => planWork(event, { repository: { owner: { login: 'o' }, name: 'r' }, ...payload }, mergeConfig({}), { surface: 'app', today: '2026-01-02' }).work.map((w) => [w.name, w.free ?? false]);
    const comment = (body: string) => plan('issue_comment', { action: 'created', sender: { login: 'a' }, issue: { number: 1, pull_request: {} }, comment: { body } });
    expect(comment('/review stop')).toEqual([['review-stop', true]]);
    expect(comment('/steward stop')).toEqual([['steward:stop', true]]);
    expect(comment('/scan')).toEqual([['scan', true]]);
    expect(comment('/review')).toEqual([['review', false]]);
  });
});
