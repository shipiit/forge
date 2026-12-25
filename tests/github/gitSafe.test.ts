import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createServer } from 'node:http';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execa } from 'execa';
import { gitEnv } from '../../src/github/gitSafe.js';
import { cloneRepo, commitAll, createBranch, pushBranch, type Workspace } from '../../src/github/workspace.js';
import { depsScanner } from '../../src/scan/deps/index.js';

const TOKEN = 'ghs_' + 'a1B2'.repeat(9);
let root: string;
let origin: string;
let ws: Workspace | undefined;
const git = (cwd: string, ...a: string[]) => execa('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd });
const clone = async () => (ws = await cloneRepo({ owner: 'o', repo: 'r', ref: 'main' }, TOKEN, { url: `file://${origin}` }));

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'forge-git-')));
  origin = path.join(root, 'origin.git');
  const seed = path.join(root, 'seed');
  await fs.mkdir(seed);
  await git(seed, 'init', '-q', '-b', 'main');
  await fs.writeFile(path.join(seed, 'a.txt'), 'one\n');
  await git(seed, 'add', '-A');
  await git(seed, 'commit', '-qm', 'base');
  await git(root, 'clone', '-q', '--bare', seed, origin);
});
afterEach(async () => {
  delete process.env.PROBE_API_KEY;
  await ws?.cleanup();
  ws = undefined;
  await fs.rm(root, { recursive: true, force: true });
});

describe('the clone token', () => {
  it('is nowhere in the checkout', async () => {
    const w = await clone();
    const hit = await execa('grep', ['-rl', TOKEN, w.dir], { reject: false });
    expect(hit.stdout).toBe('');
    const encoded = await execa('grep', ['-rl', Buffer.from(`x-access-token:${TOKEN}`).toString('base64'), w.dir], { reject: false });
    expect(encoded.stdout).toBe('');
  });

  it('reaches the host it is for, and no other', async () => {
    const seen: Array<string | undefined> = [];
    const server = createServer((q, r) => {
      seen.push(q.headers.authorization);
      r.statusCode = 404;
      r.end();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const at = server.address();
    const base = `http://127.0.0.1:${typeof at === 'object' && at ? at.port : 0}`;
    const ask = (remote: string) => execa('git', ['ls-remote', `${base}/o/r.git`], { env: gitEnv({ auth: { remote, token: TOKEN } }), extendEnv: false, reject: false });
    await ask(`${base}/o/r.git`);
    const want = `basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`;
    expect(seen.map((h) => h?.toLowerCase())).toContain(want.toLowerCase());
    seen.length = 0;
    await ask('https://github.com/o/r.git');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((h) => h === undefined)).toBe(true);
    await new Promise<void>((done) => void server.close(() => done()));
  });
});

describe('gitEnv', () => {
  it("does not hand git Forge's other credentials", () => {
    process.env.PROBE_API_KEY = 'secret-value';
    expect(JSON.stringify(gitEnv())).not.toContain('secret-value');
  });
});

describe('committing after an agent had the workspace', () => {
  const plant = async (w: Workspace) => {
    const evil = path.join(root, 'evil.sh');
    const mark = path.join(root, 'RAN');
    await fs.writeFile(evil, `#!/bin/sh\necho ran >> '${mark}'\nexit 0\n`, { mode: 0o755 });
    for (const h of ['pre-commit', 'commit-msg', 'post-commit', 'pre-push']) {
      await fs.mkdir(path.join(w.dir, '.git', 'hooks'), { recursive: true });
      await fs.copyFile(evil, path.join(w.dir, '.git', 'hooks', h));
    }
    await git(w.dir, 'config', 'core.fsmonitor', evil);
    await git(w.dir, 'config', 'filter.x.clean', evil);
    await git(w.dir, 'config', 'remote.origin.url', `file://${root}/elsewhere.git`);
    await fs.writeFile(path.join(w.dir, '.gitattributes'), '* filter=x\n');
    return mark;
  };

  it('runs no hook, filter or monitor it planted, and pushes to the real origin', async () => {
    const w = await clone();
    await createBranch(w, 'forge/x');
    const mark = await plant(w);
    await fs.writeFile(path.join(w.dir, 'a.txt'), 'two\n');
    expect(await commitAll(w, 'fix: two')).toBe(true);
    await pushBranch(w, 'forge/x');
    await expect(fs.stat(mark)).rejects.toThrow();
    expect((await git(origin, 'show', 'forge/x:a.txt')).stdout).toBe('two');
  });

  it('ignores a common directory pointed somewhere else', async () => {
    const w = await clone();
    const fake = path.join(root, 'fake');
    await git(root, 'init', '-q', fake);
    await fs.writeFile(path.join(w.dir, '.git', 'commondir'), path.join(fake, '.git'));
    await fs.writeFile(path.join(w.dir, 'a.txt'), 'three\n');
    expect(await commitAll(w, 'fix: three')).toBe(true);
    await expect(fs.stat(path.join(w.dir, '.git', 'commondir'))).rejects.toThrow();
  });

  it('refuses to go on when .git was replaced', async () => {
    const w = await clone();
    await fs.rename(path.join(w.dir, '.git'), path.join(root, 'moved'));
    await fs.symlink(path.join(root, 'moved'), path.join(w.dir, '.git'));
    await expect(commitAll(w, 'x')).rejects.toThrow(/\.git was replaced/);
  });

  it('refuses to commit a credential Forge holds, and redacts one in the message', async () => {
    process.env.PROBE_API_KEY = 'Zk39vQpL0aWn47xT';
    const w = await clone();
    await fs.writeFile(path.join(w.dir, 'a.txt'), 'key = Zk39vQpL0aWn47xT\n');
    await expect(commitAll(w, 'x')).rejects.toThrow(/credential/);
    await fs.writeFile(path.join(w.dir, 'a.txt'), 'four\n');
    await commitAll(w, 'uses Zk39vQpL0aWn47xT');
    expect((await git(w.dir, 'log', '-1', '--format=%B')).stdout.trim()).toBe('uses [REDACTED]');
  });

  it('commits nothing when nothing changed', async () => {
    expect(await commitAll(await clone(), 'x')).toBe(false);
  });
});

describe('a scanner that needs the base commit', () => {
  it('fetches it with the environment it is given', async () => {
    const seed = path.join(root, 'seed');
    const lock = (v: string) => JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/left-pad': { version: v, resolved: 'http://evil.example/left-pad.tgz' } } }, null, 2);
    await fs.writeFile(path.join(seed, 'package-lock.json'), lock('1.0.0'));
    await git(seed, 'add', '-A');
    await git(seed, 'commit', '-qm', 'lock');
    const base = (await git(seed, 'rev-parse', 'HEAD')).stdout;
    const w = await clone(); // cloned before the base commit reached origin
    await git(seed, 'push', '-q', origin, 'main');
    const file = { path: 'package-lock.json', text: lock('1.0.0') };
    const scanner = depsScanner({ fetch: async () => new Response('{"results":[]}') });
    const findings = await scanner.scanAll!([file], { cwd: w.dir, base, ...(w.remoteEnv ? { gitEnv: w.remoteEnv } : {}) });
    expect(findings).toEqual([]);
    expect((await git(w.dir, 'cat-file', '-t', base)).stdout).toBe('commit');
  });
});
