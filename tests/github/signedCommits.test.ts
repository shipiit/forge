import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { commitMerge, mergeBase } from '../../src/github/merge.js';
import { signedWorkspace } from '../../src/github/signedCommits.js';
import { realWorkspace, type Workspace } from '../../src/github/workspace.js';
import { gitDataApi } from '../helpers/gitDataApi.js';
import { mergeRepo, type MergeRepo } from '../helpers/mergeRepo.js';

let repo: MergeRepo;
let logs: string[];
beforeEach(async () => {
  repo = await mergeRepo();
  logs = [];
  await repo.push();
});
afterEach(() => repo.done());

function port(opts: Parameters<typeof gitDataApi>[1] = {}) {
  const api = gitDataApi(repo.bare, opts);
  const ops = signedWorkspace(api.octokit, (m) => logs.push(m), { ...realWorkspace, clone: ({ ref }) => repo.clone(ref) });
  return { api, ops, clone: (ref: string) => ops.clone({ owner: 'o', repo: 'r', ref }, 't') };
}
const put = (ws: Workspace, file: string, content: string | Buffer) => fs.writeFile(path.join(ws.dir, file), content);
const treeOf = (dir: Workspace, rev = 'HEAD') => dir.git.raw(['rev-parse', `${rev}^{tree}`]).then((s) => s.trim());

describe('pushing commits GitHub signs', () => {
  it('sends exactly what was committed: modes, links, binary files, deletions and odd names', async () => {
    const { api, ops, clone } = port();
    const ws = await clone('feature');
    await put(ws, 'run.sh', '#!/bin/sh\n');
    await fs.chmod(path.join(ws.dir, 'run.sh'), 0o755);
    await fs.symlink('a.txt', path.join(ws.dir, 'link'));
    await put(ws, 'raw.bin', Buffer.from([0xff, 0, 0xfe, 10]));
    await put(ws, 'naïve "quoted" name.txt', 'x');
    await fs.mkdir(path.join(ws.dir, 'deep/er'), { recursive: true });
    await put(ws, 'deep/er/f.txt', 'x');
    await fs.rm(path.join(ws.dir, 'b.txt'));
    await ops.commitAll(ws, 'fix: many things\n\nwith a body');
    const want = await treeOf(ws);
    await ops.pushBranch(ws, 'feature');

    const head = await repo.remoteHead('feature');
    expect(await api.git(['rev-parse', `${head}^{tree}`])).toBe(want);
    expect(await api.git(['log', '-1', '--format=%B', head])).toBe('fix: many things\n\nwith a body');
    const sent = api.calls.find((c) => c.route.endsWith('/commits'))?.params ?? {};
    // GitHub signs only when the request leaves these to it.
    for (const field of ['author', 'committer', 'signature']) expect(sent).not.toHaveProperty(field);
    expect(await ws.git.raw(['rev-parse', 'HEAD']).then((s) => s.trim()), 'the checkout follows').toBe(head);
    expect((await ws.git.status()).files).toEqual([]);
  });

  it('creates a branch that is new', async () => {
    const { api, ops, clone } = port();
    const ws = await clone('main');
    await ops.createBranch(ws, 'forge/fix-1');
    await put(ws, 'a.txt', 'fixed\n');
    await ops.commitAll(ws, 'fix');
    await ops.pushBranch(ws, 'forge/fix-1');
    expect(await api.git(['show', 'refs/heads/forge/fix-1:a.txt'])).toBe('fixed');
    expect(await api.git(['rev-parse', 'refs/heads/forge/fix-1^'])).toBe(await repo.remoteHead('main'));
  });

  it('sends each commit, and can push again', async () => {
    const { api, ops, clone } = port();
    const ws = await clone('feature');
    for (const n of ['1', '2']) {
      await put(ws, 'a.txt', n);
      await ops.commitAll(ws, n);
    }
    await ops.pushBranch(ws, 'feature');
    await put(ws, 'a.txt', '3');
    await ops.commitAll(ws, '3');
    await ops.pushBranch(ws, 'feature');
    expect(await api.git(['log', '-3', '--format=%s', 'refs/heads/feature'])).toBe('3\n2\n1');
    expect(api.count('/commits')).toBe(3);
  });

  it('keeps both parents of a merge, and uploads only what the merge itself wrote', async () => {
    await repo.commit({ 'a.txt': 'theirs\n', 'new.txt': 'n\n', 'b.txt': 'b2\n' }, 'theirs');
    await repo.push();
    const { api, ops, clone } = port();
    const ws = await clone('feature');
    const before = await repo.remoteHead('feature');
    await mergeBase(ws, 'main');
    await put(ws, 'a.txt', 'both\n');
    await commitMerge(ws, 'merge main');
    await ops.pushBranch(ws, 'feature');
    expect(await api.git(['log', '-1', '--format=%P', 'refs/heads/feature'])).toBe(`${before} ${await repo.remoteHead('main')}`);
    expect(await api.git(['show', 'refs/heads/feature:new.txt'])).toBe('n');
    expect(api.count('/blobs')).toBe(1);
  });

  it('never overwrites what somebody pushed meanwhile', async () => {
    const { ops, clone } = port();
    const ws = await clone('feature');
    await put(ws, 'a.txt', 'mine');
    await ops.commitAll(ws, 'mine');
    await repo.git('checkout', '-q', 'feature');
    await repo.commit({ 'a.txt': 'somebody else\n' }, 'else');
    await repo.push();
    const theirs = await repo.remoteHead('feature');
    await expect(ops.pushBranch(ws, 'feature')).rejects.toThrow(/fast forward/);
    expect(await repo.remoteHead('feature')).toBe(theirs);
  });

  it('moves nothing when what arrived is not what was sent', async () => {
    const { api, ops, clone } = port({ corrupt: true });
    const ws = await clone('feature');
    const before = await repo.remoteHead('feature');
    await put(ws, 'a.txt', 'x');
    await ops.commitAll(ws, 'x');
    await expect(ops.pushBranch(ws, 'feature')).rejects.toThrow(/did not store/);
    expect(await repo.remoteHead('feature')).toBe(before);
    expect(api.count('/{ref}')).toBe(0);
  });

  it('says so when GitHub did not sign', async () => {
    const { ops, clone } = port({ signs: false });
    const ws = await clone('feature');
    await put(ws, 'a.txt', 'x');
    await ops.commitAll(ws, 'x');
    await ops.pushBranch(ws, 'feature');
    expect(logs.join('\n')).toMatch(/not signed/);
  });

  it('does nothing when there is nothing new', async () => {
    const { api, ops, clone } = port();
    await ops.pushBranch(await clone('feature'), 'feature');
    expect(api.calls).toEqual([]);
  });
});
