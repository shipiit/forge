import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execa } from 'execa';
import { cloneRepo, createBranch, commitAll, pushBranch } from '../../src/github/workspace.js';

/**
 * Every command the agent runs, and the repository's own install and test
 * commands, run inside the clone. Whatever git keeps in that directory they can
 * read, so the installation token must not be kept there: not in the origin
 * URL, not anywhere else under .git.
 */

let root: string;
let upstream: string;
let token: string;
const saved: Record<string, string | undefined> = {};
const git = (cwd: string, ...args: string[]) => execa('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd });

/** Files under .git that contain `needle`: config, FETCH_HEAD, reflogs, the lot. */
async function gitFilesContaining(dir: string, needle: string): Promise<string[]> {
  const found: string[] = [];
  for (const e of await fs.readdir(path.join(dir, '.git'), { recursive: true, withFileTypes: true })) {
    const file = path.join(e.parentPath, e.name);
    if (e.isFile() && (await fs.readFile(file, 'latin1')).includes(needle)) found.push(path.relative(dir, file));
  }
  return found;
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-auth-'));
  // A credential-shaped value, made at runtime so none is ever committed.
  token = `test-${randomUUID()}`;

  upstream = path.join(root, 'upstream.git');
  const seed = path.join(root, 'seed');
  await fs.mkdir(seed);
  await git(seed, 'init', '-q', '-b', 'main');
  await fs.writeFile(path.join(seed, 'a.txt'), 'main');
  await git(seed, 'add', '-A');
  await git(seed, 'commit', '-qm', 'main');
  await git(root, 'clone', '-q', '--bare', seed, upstream);
  await fs.writeFile(path.join(seed, 'a.txt'), 'pull');
  await git(seed, 'commit', '-qam', 'pull');
  await git(seed, 'push', '-q', upstream, 'HEAD:refs/pull/7/head');

  // Point github.com at the local bare repository, with or without a token in
  // the URL, through a throwaway HOME so nothing outside the test is touched.
  for (const k of ['HOME', 'GIT_CONFIG_GLOBAL', 'GITHUB_API_URL', 'GHES_HOSTNAME']) saved[k] = process.env[k];
  delete process.env.GIT_CONFIG_GLOBAL;
  delete process.env.GITHUB_API_URL;
  delete process.env.GHES_HOSTNAME;
  const home = path.join(root, 'home');
  await fs.mkdir(home);
  await fs.writeFile(
    path.join(home, '.gitconfig'),
    `[url "file://${upstream}"]\n` +
      `\tinsteadOf = https://github.com/o/r.git\n` +
      `\tinsteadOf = https://x-access-token:${token}@github.com/o/r.git\n`,
  );
  process.env.HOME = home;
});

afterEach(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await fs.rm(root, { recursive: true, force: true });
});

describe('the installation token stays out of the clone', () => {
  it('is not in the origin URL or anywhere under .git after a clone', async () => {
    const ws = await cloneRepo({ owner: 'o', repo: 'r', ref: 'main' }, token);
    try {
      expect(await fs.readFile(path.join(ws.dir, 'a.txt'), 'utf8')).toBe('main');
      const { stdout } = await execa('git', ['config', '--get', 'remote.origin.url'], { cwd: ws.dir });
      expect(stdout).toBe('https://github.com/o/r.git');
      expect(await gitFilesContaining(ws.dir, token)).toEqual([]);
    } finally {
      await ws.cleanup();
    }
  });

  it('is not left behind by fetching a pull request', async () => {
    const ws = await cloneRepo({ owner: 'o', repo: 'r', ref: 'main', pull: 7 }, token);
    try {
      expect(await fs.readFile(path.join(ws.dir, 'a.txt'), 'utf8')).toBe('pull');
      expect(await gitFilesContaining(ws.dir, token)).toEqual([]);
    } finally {
      await ws.cleanup();
    }
  });

  it('is not left behind by a push, which still reaches origin', async () => {
    const ws = await cloneRepo({ owner: 'o', repo: 'r', ref: 'main' }, token);
    try {
      await createBranch(ws, 'forge/fix');
      await fs.writeFile(path.join(ws.dir, 'b.txt'), 'fix');
      expect(await commitAll(ws, 'fix')).toBe(true);
      await pushBranch(ws, 'forge/fix');
      expect((await git(upstream, 'show', 'forge/fix:b.txt')).stdout).toBe('fix');
      expect(await gitFilesContaining(ws.dir, token)).toEqual([]);
    } finally {
      await ws.cleanup();
    }
  });

  it('is handed to git per command, for the host only', async () => {
    const ws = await cloneRepo({ owner: 'o', repo: 'r', ref: 'main' }, token);
    try {
      const header = async (url: string) =>
        (await execa('git', ['config', '--get-urlmatch', 'http.extraheader', url], { cwd: ws.dir, env: ws.remoteEnv, reject: false })).stdout;
      expect(await header('https://github.com/o/r.git')).toBe(
        `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
      );
      // Another host is never sent it, and neither is a command run without it.
      expect(await header('https://attacker.example/o/r.git')).toBe('');
      expect((await execa('git', ['config', '--get-urlmatch', 'http.extraheader', 'https://github.com/o/r.git'], { cwd: ws.dir, reject: false })).stdout).toBe('');
    } finally {
      await ws.cleanup();
    }
  });
});
