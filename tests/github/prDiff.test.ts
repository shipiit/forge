import { describe, expect, it } from 'vitest';
import { fetchPrDiff } from '../../src/github/prDiff.js';
import { changedFiles, parseDiffValidLines } from '../../src/github/review.js';
import { changedParts, reviewParts } from '../../src/github/incremental.js';
import { octokitWith } from '../helpers/prDiff.js';

const AT = { owner: 'o', repo: 'r', pullNumber: 7 };
const file = (filename: string, over: object = {}) => ({ filename, status: 'modified', changes: 1, patch: '@@ -1 +1,2 @@\n a\n+b', ...over });

describe('the diff of a pull request', () => {
  it('is the one GitHub gives', async () => {
    const { octokit, listed } = octokitWith({ diff: 'diff --git a/x b/x\n' });
    expect(await fetchPrDiff(octokit, AT)).toBe('diff --git a/x b/x\n');
    expect(listed()).toBe(0);
  });

  it('is put together from the list of files when GitHub finds it too large', async () => {
    const { octokit } = octokitWith({ status: 406, files: [file('src/a.ts'), file('new.ts', { status: 'added' }), file('b.ts', { status: 'renamed', previous_filename: 'old.ts' })] });
    const text = await fetchPrDiff(octokit, AT);
    expect(changedFiles(text)).toEqual(['src/a.ts', 'new.ts', 'b.ts']);
    expect([...(parseDiffValidLines(text).get('src/a.ts') ?? [])]).toEqual([1, 2]);
    expect(text).toContain('--- /dev/null\n+++ b/new.ts');
    expect(text).toContain('diff --git a/old.ts b/b.ts\n--- a/old.ts');
  });

  it('keeps a deleted file out of the files to comment on', async () => {
    const { octokit } = octokitWith({ status: 406, files: [file('gone.ts', { status: 'removed', patch: '@@ -1 +0,0 @@\n-a' })] });
    const text = await fetchPrDiff(octokit, AT);
    expect(changedFiles(text)).toEqual([]);
    expect(text).toContain('+++ /dev/null');
  });

  it('says which file came without its changes', async () => {
    const { octokit } = octokitWith({ status: 406, files: [file('big.ts', { patch: undefined, changes: 9000 }), file('logo.png', { patch: undefined, changes: 0 })] });
    const text = await fetchPrDiff(octokit, AT);
    expect(changedFiles(text)).toEqual(['big.ts']);
    expect(text).toMatch(/9000 changed lines.*read the file/);
    expect(text).toContain('diff --git a/logo.png b/logo.png');
  });

  it('reads as changed when a file too long to show is pushed to again', async () => {
    const long = (sha: string) => octokitWith({ status: 406, files: [file('big.ts', { patch: undefined, changes: 9000, sha })] }).octokit;
    const [first, second] = [await fetchPrDiff(long('aaa'), AT), await fetchPrDiff(long('bbb'), AT)];
    expect(changedParts(second, reviewParts(first))).toEqual(new Set(['big.ts']));
  });

  it('fails when even the list is cut off, or cannot be had', async () => {
    const cut = octokitWith({ status: 406, files: Array.from({ length: 3000 }, (_, i) => file(`f${i}.ts`)) });
    await expect(fetchPrDiff(cut.octokit, AT)).rejects.toThrow(/3,000 files/);
    await expect(fetchPrDiff(octokitWith({ status: 406 }).octokit, AT)).rejects.toThrow('refused');
  });

  it('passes any other failure on', async () => {
    const { octokit, listed } = octokitWith({ status: 500, files: [file('a.ts')] });
    await expect(fetchPrDiff(octokit, AT)).rejects.toThrow('refused');
    expect(listed()).toBe(0);
  });
});
