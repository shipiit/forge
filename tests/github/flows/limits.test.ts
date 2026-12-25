import { afterEach, describe, it, expect, vi } from 'vitest';
import { limitsFor } from '../../../src/github/flows/limits.js';
import { handlePrReview } from '../../../src/github/handlers.js';
import { reviewedMarker } from '../../../src/github/incremental.js';
import { HEAD, look, pullRequest, say } from '../../helpers/pullRequest.js';

afterEach(() => vi.unstubAllEnvs());
const { deps } = pullRequest({ chat: () => say('') });

describe('how long a run may go on', () => {
  it('is the configured number of turns', () => {
    expect(limitsFor({ ...deps, maxIterations: 7 }).maxIterations).toBe(7);
    expect(limitsFor(deps).maxIterations).toBe(25);
    expect(limitsFor({ ...deps, maxIterations: 7 }, 3).maxIterations).toBe(3);
  });

  it('reads the output budget when the run starts, not when the module loads', () => {
    vi.stubEnv('FORGE_MAX_OUTPUT_TOKENS', '1234');
    expect(limitsFor(deps).maxOutputTokens).toBe(1234);
    vi.stubEnv('FORGE_MAX_OUTPUT_TOKENS', 'lots');
    expect(limitsFor(deps).maxOutputTokens).toBe(16384);
  });

  it('reaches the review', async () => {
    const pr = pullRequest({ chat: () => look(), deps: { maxIterations: 3, reviewDepth: 'light' } });
    await handlePrReview(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1 });
    expect(pr.seen.requests).toHaveLength(3);
  });
});

describe('ignore_paths', () => {
  const part = (f: string, text: string) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1 +1 @@\n-x\n+${text}\n`;
  const diff = part('src/a.js', 'KEEP_ME') + part('dist/out.js', 'BUILT') + part('web/yarn.lock', 'LOCKED');
  const ignorePaths = ['dist/**', '*.lock'];

  it('keeps ignored files out of the review', async () => {
    const pr = pullRequest({ viewer: 'f[bot]', diff, chat: () => say('[]'), deps: { ignorePaths } });
    await handlePrReview(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1 });
    const prompt = JSON.stringify(pr.seen.requests[0]);
    expect(prompt).toContain('KEEP_ME');
    expect(prompt).not.toContain('BUILT');
    expect(prompt).not.toContain('LOCKED');
  });

  it('spends nothing when there is nothing else, and does not call it a pass', async () => {
    const pr = pullRequest({ viewer: 'f[bot]', diff: part('dist/out.js', 'BUILT'), chat: () => say('[]'), deps: { ignorePaths } });
    await handlePrReview(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1 });
    expect(pr.seen.requests).toHaveLength(0);
    expect(pr.seen.reviews).toHaveLength(0);
    expect(pr.lastEdit()).toMatch(/ignore_paths/);
    expect(pr.lastEdit()).not.toMatch(/No blocking issues/);
    expect(pr.lastEdit()).toContain(reviewedMarker(HEAD));
  });
});
