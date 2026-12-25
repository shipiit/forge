import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { commitMerge, mergeBase, stillConflicted } from '../../src/github/merge.js';
import { pushBranch } from '../../src/github/workspace.js';
import { mergeRepo, type MergeRepo } from '../helpers/mergeRepo.js';

let repo: MergeRepo;
beforeEach(async () => {
  repo = await mergeRepo();
});
afterEach(() => repo.done());

describe('merging the base branch', () => {
  it('names the conflicts, and commits a real merge once they are resolved', async () => {
    await repo.commit({ 'a.txt': 'theirs\n' }, 'theirs');
    await repo.push();
    const ws = await repo.clone('feature');
    const merge = await mergeBase(ws, 'main');
    expect(merge).toMatchObject({ upToDate: false, conflicts: ['a.txt'] });
    expect(merge.unmarked.size).toBe(0);
    expect(await stillConflicted(ws, merge)).toEqual(['a.txt']);
    await fs.writeFile(path.join(ws.dir, 'a.txt'), 'both\n');
    expect(await stillConflicted(ws, merge)).toEqual([]);
    await commitMerge(ws, 'Merge main into feature');
    await pushBranch(ws, 'feature');
    expect(await repo.remoteHead('feature')).toBe((await ws.git.revparse(['HEAD'])).trim());
    expect((await ws.git.raw(['rev-list', '--parents', '-n1', 'HEAD'])).trim().split(' ')).toHaveLength(3);
  });

  it('commits a merge resolved to exactly what the branch had', async () => {
    await repo.commit({ 'a.txt': 'theirs\n' }, 'theirs');
    await repo.push();
    const ws = await repo.clone('feature');
    await mergeBase(ws, 'main');
    await fs.writeFile(path.join(ws.dir, 'a.txt'), 'mine\n');
    await commitMerge(ws, 'm');
    expect((await mergeBase(ws, 'main')).upToDate).toBe(true);
  });

  // Git writes no markers for these, so a file without markers says nothing about whether anybody looked at it.
  it.each<[string, string, Record<string, string | Buffer | null>, Record<string, string | Buffer | null>]>([
    ['a file one side deleted', 'a.txt', {}, { 'a.txt': null }],
    ['a binary file both sides changed', 'logo.bin', { 'logo.bin': Buffer.from([0, 9, 9]) }, { 'logo.bin': Buffer.from([0, 7, 7]) }],
  ])('does not take %s for resolved until something was done about it', async (_what, file, mine, theirs) => {
    if (Object.keys(mine).length) {
      await repo.git('checkout', '-q', 'feature');
      await repo.commit(mine, 'more of mine');
      await repo.git('checkout', '-q', 'main');
    }
    await repo.commit(theirs, 'theirs');
    await repo.push();
    const ws = await repo.clone('feature');
    const merge = await mergeBase(ws, 'main');
    expect(merge.conflicts).toEqual([file]);
    expect([...merge.unmarked.keys()]).toEqual([file]);
    expect(await stillConflicted(ws, merge)).toEqual([file]);
    await fs.rm(path.join(ws.dir, file));
    expect(await stillConflicted(ws, merge)).toEqual([]);
  });

  it('finds common history far beyond what a shallow clone brings', async () => {
    await repo.pad('main', 70);
    await repo.commit({ 'a.txt': 'theirs\n' }, 'theirs');
    await repo.git('checkout', '-q', 'feature');
    await repo.pad('feature', 70);
    await repo.push();
    const ws = await repo.clone('feature');
    expect((await ws.git.raw(['rev-list', '--count', 'HEAD'])).trim()).toBe('50');
    expect((await mergeBase(ws, 'main')).conflicts).toEqual(['a.txt']);
  });

  it('says so when there is nothing to merge, or no conflict', async () => {
    await repo.push();
    expect(await mergeBase(await repo.clone('feature'), 'main')).toMatchObject({ upToDate: true, conflicts: [] });
    await repo.commit({ 'b.txt': 'new\n' }, 'elsewhere');
    await repo.push();
    expect(await mergeBase(await repo.clone('feature'), 'main')).toMatchObject({ upToDate: false, conflicts: [] });
  });

  it('refuses a branch name that is an option', async () => {
    await repo.push();
    await expect(mergeBase(await repo.clone('feature'), '--upload-pack=x')).rejects.toThrow(/not a branch name/);
  });
});
