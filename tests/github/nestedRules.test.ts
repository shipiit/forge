import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { composeReviewSystemPrompt, loadRepoInstructions, reviewRulePaths } from '../../src/github/conventions.js';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-rules-'));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));
async function put(file: string, text: string) {
  await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
  await fs.writeFile(path.join(dir, file), text);
}

describe('REVIEW.md in a folder', () => {
  it('is looked for next to and above every changed file, once each', () => {
    expect(reviewRulePaths(['api/v1/a.ts', 'api/v1/b.ts', 'web/x.ts', 'top.ts'])).toEqual(['REVIEW.md', 'api/REVIEW.md', 'web/REVIEW.md', 'api/v1/REVIEW.md']);
    expect(reviewRulePaths([])).toEqual(['REVIEW.md']);
  });

  it('applies to its folder, most specific last', async () => {
    await put('REVIEW.md', 'ROOT_RULE');
    await put('api/REVIEW.md', 'API_RULE');
    await put('api/v1/REVIEW.md', 'V1_RULE');
    await put('web/REVIEW.md', 'WEB_RULE');
    const found = await loadRepoInstructions(dir, ['api/v1/a.ts']);
    expect(found.found).toEqual(['REVIEW.md', 'api/REVIEW.md', 'api/v1/REVIEW.md']);
    const prompt = composeReviewSystemPrompt('base', found);
    expect(prompt).not.toContain('WEB_RULE');
    expect(prompt).toMatch(/ROOT_RULE[\s\S]*only to files under `api\/`[\s\S]*API_RULE[\s\S]*only to files under `api\/v1\/`[\s\S]*V1_RULE/);
  });

  it('works without one at the root, and shares one size limit', async () => {
    await put('a/REVIEW.md', 'x'.repeat(7000));
    await put('b/REVIEW.md', 'y'.repeat(7000));
    const { reviewInstructions } = await loadRepoInstructions(dir, ['a/1.ts', 'b/2.ts']);
    expect(reviewInstructions).toContain('xxx');
    expect(reviewInstructions.length).toBeLessThan(9000);
  });

  it('changes nothing for a repository with only the root one', async () => {
    await put('REVIEW.md', 'ROOT_RULE');
    expect((await loadRepoInstructions(dir, ['a/1.ts'])).reviewInstructions).toBe('ROOT_RULE');
  });
});
