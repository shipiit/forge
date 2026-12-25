import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execa } from 'execa';
import { cloneRepo, type Workspace } from '../../src/github/workspace.js';

/** A real repository on disk whose `feature` branch changed `a.txt`, for merging `main` into. */
export async function mergeRepo() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'forge-merge-')));
  const seed = path.join(root, 'seed');
  const bare = path.join(root, 'r.git');
  const open: Workspace[] = [];
  const git = async (...args: string[]): Promise<string> => (await execa('git', ['-c', 'user.name=t', '-c', 'user.email=t@x', ...args], { cwd: seed })).stdout;
  /** Null deletes the file. */
  const commit = async (files: Record<string, string | Buffer | null>, message: string): Promise<void> => {
    for (const [f, text] of Object.entries(files)) await (text === null ? fs.rm(path.join(seed, f)) : fs.writeFile(path.join(seed, f), text));
    await git('add', '-A');
    await git('commit', '-qm', message);
  };
  await fs.mkdir(seed);
  await execa('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  await git('init', '-q', '-b', 'main');
  await git('remote', 'add', 'origin', bare);
  await commit({ 'a.txt': 'one\n', 'b.txt': 'b\n', 'logo.bin': Buffer.from([0, 1, 2]) }, 'base');
  await git('checkout', '-qb', 'feature');
  await commit({ 'a.txt': 'mine\n' }, 'mine');
  await git('checkout', '-q', 'main');
  return {
    bare,
    git,
    commit,
    push: () => git('push', '-q', 'origin', 'main', 'feature'),
    clone: async (ref: string, pull?: number): Promise<Workspace> => {
      const ws = await cloneRepo({ owner: 'o', repo: 'r', ref, ...(pull ? { pull } : {}) }, 't', { url: `file://${bare}` });
      open.push(ws);
      return ws;
    },
    /** The commit a branch is at on the server. */
    remoteHead: async (branch: string): Promise<string> => (await git('ls-remote', 'origin', `refs/heads/${branch}`)).slice(0, 40),
    /** Many empty commits on a branch, in one go. */
    pad: async (branch: string, count: number): Promise<void> => {
      const one = (i: number) => `commit refs/heads/${branch}\ncommitter t <t@x> ${1_700_000_000 + i} +0000\ndata 1\n.\n${i ? '' : `from refs/heads/${branch}^0\n`}\n`;
      await execa('git', ['fast-import', '--quiet'], { cwd: seed, input: Array.from({ length: count }, (_, i) => one(i)).join('') });
      await git('reset', '-q', '--hard');
    },
    done: async (): Promise<void> => {
      await Promise.all(open.map((ws) => ws.cleanup()));
      await fs.rm(root, { recursive: true, force: true });
    },
  };
}
export type MergeRepo = Awaited<ReturnType<typeof mergeRepo>>;
