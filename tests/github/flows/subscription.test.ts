import { describe, it, expect } from 'vitest';
import { handleReviewStop, type HandlerDeps } from '../../../src/github/handlers.js';
import { subscribe } from '../../../src/github/flows/subscription.js';
import type { OctokitLike } from '../../../src/github/pr.js';

function setup(over: Record<string, unknown> = {}) {
  const did: string[] = [];
  const logs: string[] = [];
  const issues = {
    async addLabels(p: { labels: string[] }) { did.push(`+${p.labels.join()}`); },
    async removeLabel(p: { name: string }) { did.push(`-${p.name}`); },
    async createComment(p: { body: string }) { did.push(p.body); return { data: { id: 1 } }; },
    ...over,
  };
  const deps = { octokit: { rest: { issues } } as unknown as OctokitLike, log: (m: string) => logs.push(m) } as unknown as HandlerDeps;
  return { deps, did, logs };
}
const at = { owner: 'o', repo: 'r', pullNumber: 7 };

describe('review stop', () => {
  it('marks the pull request, ends the subscription and says so', async () => {
    const t = setup();
    await handleReviewStop(t.deps, at);
    expect(t.did.slice(0, 2)).toEqual(['+forge:review-off', '-forge:review-always']);
    expect(t.did[2]).toMatch(/pushes no longer start a review.*`\/review always`/s);
  });
  it('does not claim it when the label could not be added', async () => {
    const t = setup({ async addLabels() { throw new Error('403'); } });
    await handleReviewStop(t.deps, at);
    expect(t.did.join()).toMatch(/could not/);
    expect(t.did.join()).not.toMatch(/no longer/);
  });
  it('does not mind that there was no subscription', async () => {
    const t = setup({ async removeLabel() { throw new Error('404'); } });
    await handleReviewStop(t.deps, at);
    expect(t.did[1]).toMatch(/no longer/);
  });
});

describe('review always', () => {
  it('undoes a stop', async () => {
    const t = setup();
    await subscribe(t.deps, at);
    expect(t.did).toEqual(['+forge:review-always', '-forge:review-off']);
  });
  it('is a log line, not a failure, when labels are not allowed', async () => {
    const t = setup({ async addLabels() { throw new Error('403'); } });
    await subscribe(t.deps, at);
    expect(t.logs.join()).toMatch(/403/);
  });
});
