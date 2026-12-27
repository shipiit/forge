import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentResult } from '../../../src/agent/loop.js';
import { handleIssueFix, handlePrReview } from '../../../src/github/handlers.js';
import { SQLiteRecorder } from '../../../src/usage/sqlite.js';
import { tracked } from '../../../src/usage/track.js';
import { DIFF, look, pullRequest, say, type World } from '../../helpers/pullRequest.js';

let dir: string;
let rec: SQLiteRecorder;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-totals-'));
  rec = new SQLiteRecorder({ file: path.join(dir, 'usage.db') });
});
afterEach(async () => {
  await rec.close();
  await fs.rm(dir, { recursive: true, force: true });
});

const AT = { owner: 'o', repo: 'r' };

/** Drives a flow with a real recorder. Gives what the run said just before it ended, what it says now, and its turns. */
async function record(world: World, flow: (pr: ReturnType<typeof pullRequest>) => Promise<unknown>) {
  const pr = pullRequest(world);
  const totals = () => ({ ...rec.database.prepare('SELECT input_tokens, output_tokens, iterations FROM runs').get() });
  let live = {};
  await tracked({ recorder: rec, client: pr.deps.client, meta: { ...AT, host: 'github.com', surface: 'app', flow: 'review', trigger: 't' } }, async (run) => {
    pr.deps.run = run;
    await flow(pr);
    live = totals();
  });
  return { pr, live, ended: totals(), phases: rec.database.prepare('SELECT phase FROM turns ORDER BY phase').all().map((r) => r.phase) };
}

it('every reviewer of a deep review keeps its own turns', async () => {
  const { live, ended, phases } = await record({ chat: () => say('[]'), deps: { reviewDepth: 'deep' } }, (pr) => handlePrReview(pr.deps, { ...AT, pullNumber: 1 }));
  expect(phases).toEqual(['finder', 'finder#2', 'finder#3']);
  expect(ended).toEqual({ input_tokens: 3, output_tokens: 3, iterations: 3 });
  expect(live).toEqual(ended);
});

it('a fix pays for the work it handed on, also when that was handed on again', async () => {
  const hand = (task: string) => ({ ...look(), toolCalls: [{ id: 's', name: 'spawn_subagent', args: { task } }] });
  const edit = { ...look(), toolCalls: [{ id: 'e', name: 'write_file', args: { path: 'a.js', content: 'x=2\n' } }] };
  // main hands on, that hands on again, which answers; then the middle one, then main edits and is done.
  const script = [hand('one'), hand('two'), say('two done'), say('one done'), edit, say('Fixed it.')];
  const { pr, live, ended, phases } = await record({ viewer: 'shipit-forge[bot]', changed: DIFF, chat: (n) => script[n - 1] ?? say('[]'), deps: { selfReview: false, showCost: true } }, (p) =>
    handleIssueFix(p.deps, { ...AT, defaultBranch: 'main', issueNumber: 3, issueTitle: 'bug', issueBody: null }));
  expect(phases).toEqual(['main', 'main', 'main', 'sub0.1', 'sub0.1', 'sub1.1']);
  expect(ended).toEqual({ input_tokens: 6, output_tokens: 6, iterations: 6 });
  expect(live).toEqual(ended);
  expect(pr.lastEdit()).toMatch(/6 in \+ 6 out tokens/);
});

it('a fix that fails still pays for the work it handed on', async () => {
  const add = vi.fn((r: AgentResult) => r);
  const hand = { ...look(), toolCalls: [{ id: 's', name: 'spawn_subagent', args: { task: 'one' } }] };
  const pr = pullRequest({ viewer: 'shipit-forge[bot]', chat: (n) => (n === 1 ? hand : n === 2 ? say('one done') : new Error('401 provider down')) });
  pr.deps.run = { id: 'r', listen: () => () => {}, add, findings: vi.fn(), artifact: vi.fn(), output: vi.fn(), link: vi.fn(), skip: vi.fn() };
  await expect(handleIssueFix(pr.deps, { ...AT, defaultBranch: 'main', issueNumber: 3, issueTitle: 'bug', issueBody: null })).rejects.toThrow('provider down');
  expect(add.mock.calls.map(([r]) => r.finalText)).toEqual(['one done']);
});
