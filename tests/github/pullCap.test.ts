import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultConfig, mergeConfig } from '../../src/config.js';
import { execute } from '../../src/github/execute.js';
import type { HandlerDeps } from '../../src/github/handlers.js';
import { planWork, type Work } from '../../src/github/plan.js';
import { noopRecorder, SQLiteRecorder } from '../../src/usage/index.js';
import type { RunMeta } from '../../src/usage/types.js';

const BOT = 'shipit-forge[bot]';

async function database(runs: Array<[Partial<RunMeta>, number]>) {
  const db = new SQLiteRecorder({ file: path.join(mkdtempSync(path.join(os.tmpdir(), 'forge-pull-cap-')), 'u.db') });
  for (const [over, usd] of runs) {
    const id = await db.startRun({ host: 'github.com', owner: 'o', repo: 'r', surface: 'app', flow: 'review', trigger: 't', provider: 'fake', model: 'm', startedAt: 1, ...over });
    await db.endRun(id, { endedAt: 2, status: 'ok', iterations: 1, usage: { inputTokens: 1, outputTokens: 1 }, usd, usdUncached: usd });
  }
  return db;
}

interface Start { over?: Partial<Work>; trigger?: string; viewer?: string; earlier?: string[] }

async function start(caps: Partial<HandlerDeps>, recorder: Parameters<typeof execute>[1]['recorder'], s: Start = {}) {
  const said: string[] = [];
  const logs: string[] = [];
  let given: HandlerDeps | undefined;
  const viewer = 'viewer' in s ? s.viewer : BOT;
  const deps = {
    client: { id: 'fake', model: 'm' },
    log: (m: string) => logs.push(m),
    octokit: {
      graphql: async () => ({ viewer: { login: viewer } }),
      rest: {
        issues: {
          createComment: async (p: { body: string }) => { said.push(p.body); return { data: { id: 1 } }; },
          listComments: async () => ({ data: (s.earlier ?? []).map((body, id) => ({ id, body, user: { login: BOT } })) }),
        },
      },
    },
    ...caps,
  } as unknown as HandlerDeps;
  const work: Work = { name: 'review', flow: 'review', writes: false, owner: 'o', repo: 'r', prNumber: 5, onPull: 5, run: async (d) => { given = d; }, ...s.over };
  await execute([work], { surface: 'app', trigger: s.trigger ?? 'pull_request.synchronize', log: (m) => logs.push(m), depsFor: async () => deps, recorder });
  return { ran: given !== undefined, given, said, logs };
}

describe('a spend cap for one pull request', () => {
  it('counts what was spent on it, whichever way it was started, and nothing else', async () => {
    const db = await database([[{ prNumber: 5 }, 3], [{ issueNumber: 5 }, 2], [{ prNumber: 6 }, 50], [{ prNumber: 5, repo: 'other' }, 50]]);
    expect((await start({ spendCapPerPullUsd: 6 }, db)).ran).toBe(true);
    expect((await start({ spendCapPerPullUsd: 5 }, db)).ran).toBe(false);
  });

  it('gives a run what is left, when that is less than one run may spend', async () => {
    const db = await database([[{ prNumber: 5 }, 3]]);
    expect((await start({ spendCapPerPullUsd: 5, spendCapPerRunUsd: 10 }, db)).given?.spendCapPerRunUsd).toBe(2);
    expect((await start({ spendCapPerPullUsd: 5, spendCapPerRunUsd: 1 }, db)).given?.spendCapPerRunUsd).toBe(1);
    expect((await start({ spendCapPerPullUsd: 5 }, db)).given?.spendCapPerRunUsd).toBe(2);
  });

  it('says so once when nobody asked, and every time somebody does', async () => {
    const db = await database([[{ prNumber: 5 }, 9]]);
    const first = await start({ spendCapPerPullUsd: 5 }, db);
    expect(first.said).toHaveLength(1);
    expect(first.said[0]).toMatch(/spend_cap_per_pull_usd/);
    expect(first.said[0]).not.toContain('$');
    expect((await start({ spendCapPerPullUsd: 5 }, db, { earlier: first.said })).said).toEqual([]);
    expect((await start({ spendCapPerPullUsd: 5 }, db, { earlier: first.said, trigger: 'issue_comment.created' })).said).toHaveLength(1);
  });

  it('stays quiet when it cannot tell whether it has said so', async () => {
    const db = await database([[{ prNumber: 5 }, 9]]);
    const t = await start({ spendCapPerPullUsd: 5 }, db, { viewer: undefined });
    expect(t).toMatchObject({ ran: false, said: [] });
  });

  it('is about pull requests, and holds nothing that is free', async () => {
    const db = await database([[{ issueNumber: 5 }, 9]]);
    expect((await start({ spendCapPerPullUsd: 5 }, db, { over: { prNumber: undefined, onPull: undefined, issueNumber: 5 } })).ran).toBe(true);
    expect((await start({ spendCapPerPullUsd: 5 }, db, { over: { free: true } })).ran).toBe(true);
  });

  const repository = { name: 'r', owner: { login: 'o' }, default_branch: 'main' };
  const plan = (event: string, payload: object, raw: object = {}) => planWork(event, { repository, sender: { login: 'ana' }, ...payload }, mergeConfig(raw), { surface: 'app', today: 'd' }).work;
  const commented = (body: string, isPull: boolean) => plan('issue_comment', { action: 'created', issue: { number: 5, ...(isPull ? { pull_request: {} } : {}) }, comment: { body } }, { routines: [{ name: 'tidy', skill: 'triage', manual: true }] });

  it.each<[string, Work[]]>([
    ['/audit on one', commented('/audit', true)],
    ['/run on one', commented('/run tidy', true)],
    ['a question on one', commented('@shipit-forge why?', true)],
    ['a routine that reacts to one', plan('pull_request', { action: 'labeled', pull_request: { number: 5, head: { ref: 'f' }, base: { ref: 'main' } } }, { routines: [{ name: 'tidy', skill: 'triage', events: ['pull_request.labeled'] }] })],
  ])('holds %s as well', async (_what, work) => {
    const db = await database([[{ prNumber: 5 }, 9]]);
    const costly = work.filter((w) => !w.free);
    expect(costly).toHaveLength(1);
    for (const { run: _run, wanted: _wanted, ...over } of costly) expect((await start({ spendCapPerPullUsd: 5 }, db, { over: { ...over, prNumber: over.prNumber } })).ran).toBe(false);
  });

  it('leaves the same commands on an issue alone', async () => {
    const db = await database([[{ issueNumber: 5 }, 9]]);
    for (const { run: _run, wanted: _wanted, ...over } of [...commented('/audit', false), ...commented('/run tidy', false)]) {
      expect((await start({ spendCapPerPullUsd: 5 }, db, { over: { ...over, prNumber: undefined } })).ran).toBe(true);
    }
  });

  it('counts conflicts for the pull request that has them, not for the one whose merge caused them', async () => {
    const db = await database([[{ prNumber: 5 }, 9], [{ prNumber: 6 }, 3], [{ prNumber: 7 }, 5]]);
    const base = plan('pull_request', { action: 'closed', pull_request: { number: 5, merged: true, base: { ref: 'main' }, head: { ref: 'f' } } }).find((w) => w.name === 'steward:base');
    if (!base) throw new Error('a merge should set off work on the base branch');
    const { run: _run, wanted: _wanted, ...over } = base;
    const t = await start({ spendCapPerPullUsd: 5, spendCapPerRunUsd: 4 }, db, { over });
    expect(t.ran).toBe(true);
    const at = (pullNumber: number) => ({ owner: 'o', repo: 'r', pullNumber });
    const given: Array<number | undefined> = [];
    await t.given?.forPull?.(at(6), async (d) => { given.push(d.spendCapPerRunUsd); });
    await t.given?.forPull?.(at(7), async (d) => { given.push(d.spendCapPerRunUsd); });
    expect(given).toEqual([2]);
    expect(t.said).toHaveLength(1);
    const rows = db.database.prepare("SELECT pr_number, status FROM runs WHERE started_at > 1 ORDER BY rowid").all();
    expect(rows).toMatchObject([{ pr_number: 5, status: 'ok' }, { pr_number: 6, status: 'ok' }, { pr_number: 7, status: 'skipped' }]);
  });

  it('says that it cannot count without the usage database', async () => {
    const t = await start({ spendCapPerPullUsd: 5 }, noopRecorder);
    expect(t.ran).toBe(true);
    expect(t.logs.join()).toMatch(/FORGE_USAGE/);
  });

  it.each([[4, 4], [0, Infinity], [-1, Infinity], ['5', Infinity]])('reads %s from agent.yml as %s', (raw, cap) => {
    expect(mergeConfig({ spend_cap_per_pull_usd: raw }, defaultConfig({})).spendCapPerPullUsd).toBe(cap);
  });

  it('has a default for the server, which a repository can change', () => {
    const base = defaultConfig({ FORGE_SPEND_CAP_PULL: '7' });
    expect(base.spendCapPerPullUsd).toBe(7);
    expect(mergeConfig({ spend_cap_per_pull_usd: 3 }, base).spendCapPerPullUsd).toBe(3);
  });
});
