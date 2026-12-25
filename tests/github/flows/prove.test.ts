import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { handlePrReview, type HandlerDeps } from '../../../src/github/handlers.js';
import { realWorkspace } from '../../../src/github/workspace.js';
import type { ChatRequest, ChatResult } from '../../../src/providers/types.js';
import { mergeRepo, type MergeRepo } from '../../helpers/mergeRepo.js';
import { pullRequest, say, usage } from '../../helpers/pullRequest.js';

/** Real git, real commands: a proof is only worth something if it was run. */

let repo: MergeRepo;
beforeEach(async () => {
  repo = await mergeRepo();
  await repo.commit({ 'sum.cjs': 'module.exports = (a, b) => a + b;\n' }, 'sum');
  await repo.git('checkout', '-qb', 'pr');
  await repo.commit({ 'sum.cjs': 'module.exports = (a, b) => a - b;\n' }, 'break it');
  await repo.git('push', '-q', 'origin', 'main', 'pr:refs/pull/1/head');
});
afterEach(() => repo.done());

const DIFF = 'diff --git a/sum.cjs b/sum.cjs\n--- a/sum.cjs\n+++ b/sum.cjs\n@@ -1 +1 @@\n-module.exports = (a, b) => a + b;\n+module.exports = (a, b) => a - b;\n';
const finding = { file: 'sum.cjs', startLine: 1, endLine: 1, lens: 'quality', severity: 'high', category: 'logic', title: 'It subtracts', body: 'b', evidence: '(a, b) => a - b' };
const TEST = "require('node:assert').strictEqual(require('./sum.cjs')(2, 3), 5);\n";
const write = (path: string, content: string): ChatResult => ({ text: '', toolCalls: [{ id: 'w', name: 'write_file', args: { path, content } }], usage, stopReason: 'tool_use' });
const isProver = (req: ChatRequest) => req.system.includes('reproduce');

async function review(steps: ChatResult[], deps: Partial<HandlerDeps> = {}, over: { findings?: object[]; fork?: boolean; tokens?: number } = {}) {
  let n = 0;
  const pr = pullRequest({
    viewer: 'shipit-forge[bot]',
    diff: DIFF,
    chat: (_t, req) => {
      if (isProver(req)) return steps[n++] ?? say('{"command":null}');
      const answer = say(req.system.includes('verifier') ? '[{"id":0,"verdict":"confirmed"}]' : JSON.stringify(over.findings ?? [finding]));
      return over.tokens ? { ...answer, usage: { inputTokens: over.tokens, outputTokens: 0 } } : answer;
    },
    deps: { proveFindings: true, workspace: { ...realWorkspace, clone: ({ ref, pull }) => repo.clone(ref, pull) }, ...deps },
  });
  const get = pr.deps.octokit.rest.pulls.get;
  pr.deps.octokit.rest.pulls.get = async (p) => {
    const { data } = await get(p);
    return { data: { ...data, head: { ...data.head, repo: { full_name: over.fork ? 'eve/r' : 'o/r' } } } };
  };
  await handlePrReview(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1 });
  return { ...pr, comment: pr.seen.reviews[0]?.comments[0]?.body ?? '', provers: pr.seen.requests.filter(isProver) };
}
const reproduced = [write('repro.cjs', TEST), say('{"command":"node repro.cjs","files":["repro.cjs"]}')];

describe('proving a finding', () => {
  it('runs the reproduction itself, with the change and without it', async () => {
    const pr = await review(reproduced);
    expect(pr.comment).toContain('`node repro.cjs` fails with this change and passes without it');
    expect(pr.comment).toContain('strictEqual');
    expect(pr.lastEdit()).toMatch(/reproduced 1 of 1/i);
  });

  it.each<[string, ChatResult[]]>([
    ['fails either way', [write('repro.cjs', 'process.exit(1);\n'), say('{"command":"node repro.cjs","files":["repro.cjs"]}')]],
    ['passes either way', [write('repro.cjs', '\n'), say('{"command":"node repro.cjs","files":["repro.cjs"]}')]],
    ['names a file it never wrote', [say('{"command":"node repro.cjs","files":["repro.cjs"]}')]],
    ['only fails because the agent changed the code', [write('b.txt', 'changed'), write('repro.cjs', "if (require('fs').readFileSync('b.txt', 'utf8') === 'changed') process.exit(1);\n"), say('{"command":"node repro.cjs","files":["repro.cjs"]}')]],
    ['replaces a file of the project', [write('sum.cjs', 'process.exit(1);\n'), say('{"command":"node sum.cjs","files":["sum.cjs"]}')]],
    ['is not there', [say('{"command":null,"why":"needs a server"}')]],
  ])('claims nothing for one that %s, and still posts the finding', async (_why, steps) => {
    const pr = await review(steps);
    expect(pr.provers.length).toBeGreaterThan(0);
    expect(pr.seen.reviews[0]?.comments).toHaveLength(1);
    expect(pr.comment).not.toMatch(/fails with this change/);
    expect(pr.lastEdit()).toMatch(/reproduced 0 of 1/i);
  });

  it('is off unless asked for, and is not tried on what is not serious', async () => {
    expect((await review(reproduced, { proveFindings: false })).provers).toHaveLength(0);
    expect((await review(reproduced, {}, { findings: [{ ...finding, severity: 'medium' }] })).provers).toHaveLength(0);
  });

  it('never runs a fork\'s code on a machine that cannot isolate it', async () => {
    const before = process.env.FORGE_SANDBOX;
    process.env.FORGE_SANDBOX = 'off';
    try {
      const pr = await review(reproduced, {}, { fork: true });
      expect(pr.provers).toHaveLength(0);
      expect(pr.seen.reviews[0]?.comments).toHaveLength(1);
    } finally {
      if (before === undefined) delete process.env.FORGE_SANDBOX;
      else process.env.FORGE_SANDBOX = before;
    }
  });

  it('does not lose the review when it cannot get a checkout to try things in', async () => {
    let clones = 0;
    const clone: typeof realWorkspace.clone = ({ ref, pull }) => (clones++ === 0 ? repo.clone(ref, pull) : Promise.reject(new Error('no space')));
    const pr = await review(reproduced, { workspace: { ...realWorkspace, clone } });
    expect(clones).toBeGreaterThan(1);
    expect(pr.seen.reviews[0]?.comments).toHaveLength(1);
  });

  it('spends no more than the run may', async () => {
    // $3 to find it and $3 to verify it, at the price of an unknown model.
    const cost = { tokens: 1_000_000 };
    expect((await review(reproduced, { spendCapPerRunUsd: 5 }, cost)).provers).toHaveLength(0);
    expect((await review(reproduced, { spendCapPerRunUsd: 50 }, cost)).provers.length).toBeGreaterThan(0);
  });
});
