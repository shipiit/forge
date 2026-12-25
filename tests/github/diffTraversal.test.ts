import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execa } from 'execa';
import { simpleGit } from 'simple-git';
import { changedFiles, parseDiffValidLines, parseDiffLineText } from '../../src/github/review.js';
import { seedChangedFiles } from '../../src/github/flows/context.js';
import { handlePrReview, type HandlerDeps } from '../../src/github/handlers.js';
import { FakeLLMClient } from '../../src/providers/fake.js';
import { runScanners, secretsScanner } from '../../src/scan/index.js';

// A pull request controls the content of its diff, not its headers. An added
// line that reads `++ ../x` is printed by git as `+++ ../x` — the same text as
// a file header — and must not become a path the server goes and reads.

let root: string;
let ws: string;
let outside: string;
let diff: string;
// Built at runtime so no credential-shaped literal is committed.
const fakeKey = ['AKIA', 'Q7RZ4N2XKD9WPLMV'].join('');
const marker = `FORGE_TEST_SECRET=${'x'.repeat(4)}-${process.pid}`;

const git = (...args: string[]) => execa('git', args, { cwd: ws });

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-traversal-'));
  ws = path.join(root, 'ws');
  outside = path.join(root, 'outside.env');
  await fs.mkdir(ws);
  await fs.writeFile(outside, `${marker}\nAWS_ACCESS_KEY_ID="${fakeKey}"\n`);

  await git('init', '-q');
  await fs.writeFile(path.join(ws, 'notes.txt'), 'first\n');
  await fs.writeFile(path.join(ws, 'zzz.txt'), 'one\n');
  await git('add', '.');
  await git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');

  // The attack: one added line in notes.txt that looks like a header.
  const escape = path.relative(ws, outside);
  await fs.writeFile(path.join(ws, 'notes.txt'), `first\n++ ${escape}\n++ b/${escape}\n`);
  await fs.writeFile(path.join(ws, 'zzz.txt'), 'one\ntwo\n');
  diff = (await git('diff')).stdout;
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('a diff content line that looks like a file header', () => {
  it('is what git really prints', () => {
    expect(diff).toMatch(/^\+\+\+ \.\.\//m);
  });

  it('is not a changed file', () => {
    expect(changedFiles(diff)).toEqual(['notes.txt', 'zzz.txt']);
  });

  it('is an added line of the file it belongs to', () => {
    expect([...parseDiffValidLines(diff).keys()]).toEqual(['notes.txt', 'zzz.txt']);
    const notes = parseDiffLineText(diff).get('notes.txt')!;
    expect(notes.get(2)).toBe(`++ ${path.relative(ws, outside)}`);
    expect(notes.get(3)).toBe(`++ b/${path.relative(ws, outside)}`);
    expect(parseDiffLineText(diff).get('zzz.txt')!.get(2)).toBe('two');
  });

  it('is never read into the review prompt', async () => {
    const seeded = await seedChangedFiles(ws, diff, () => {});
    const text = seeded && seeded.type === 'text' ? seeded.text : '';
    expect(text).toContain('--- notes.txt ---');
    expect(text).not.toContain(marker);
  });
});

describe('a changed path that leads out of the workspace', () => {
  const evilDiff = [
    `diff --git a/x b/x`,
    `--- a/x`,
    `+++ b/../outside.env`,
    `@@ -0,0 +1 @@`,
    `+x`,
    `diff --git a/link.env b/link.env`,
    `--- /dev/null`,
    `+++ b/link.env`,
    `@@ -0,0 +1 @@`,
    `+../outside.env`,
  ].join('\n');

  beforeAll(async () => {
    // A pull request may add a symlink; checking it out makes one on disk.
    await fs.symlink(outside, path.join(ws, 'link.env'));
  });

  it('is not seeded, by name or through a symlink', async () => {
    const seeded = await seedChangedFiles(ws, evilDiff, () => {});
    const text = seeded && seeded.type === 'text' ? seeded.text : '';
    expect(text).not.toContain(marker);
  });

  it('is not scanned, by name or through a symlink', async () => {
    const findings = await runScanners({ cwd: ws, only: new Set(['../outside.env', 'link.env']) }, [secretsScanner]);
    expect(findings).toEqual([]);
  });

  it('still scans a file that is inside', async () => {
    await fs.writeFile(path.join(ws, 'inside.env'), `AWS_ACCESS_KEY_ID="${fakeKey}"\n`);
    const findings = await runScanners({ cwd: ws, only: new Set(['inside.env']) }, [secretsScanner]);
    expect(findings.map((f) => f.file)).toContain('inside.env');
  });
});

// The same attacks through the handler the webhook calls, so that a reader the
// review really uses cannot lose its guard while a copy of it keeps one.
describe('a review of a pull request that points outside the workspace', () => {
  /** Reviews a pull request that writes `lines` to notes.txt and links env.link to `target`. */
  async function review(lines: string, target?: string, forge: (d: string) => string = (d) => d) {
    const dir = await fs.mkdtemp(path.join(root, 'pr-'));
    const run = (...args: string[]) => execa('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir });
    await run('init', '-q', '-b', 'main');
    await fs.writeFile(path.join(dir, 'notes.txt'), 'first\n');
    await run('add', '-A');
    await run('commit', '-qm', 'base');
    await run('checkout', '-q', '--detach');
    await fs.writeFile(path.join(dir, 'notes.txt'), `first\n${lines}`);
    if (target) await fs.symlink(target, path.join(dir, 'env.link'));
    await run('add', '-A');
    await run('commit', '-qm', 'pr');
    const prDiff = forge(`${(await run('diff', 'main', 'HEAD')).stdout}\n`);

    const posted: unknown[] = [];
    const post = async (p: unknown) => { posted.push(p); return { data: { id: 1, html_url: 'u' } }; };
    const none = async () => ({ data: [] });
    const octokit = {
      rest: {
        issues: { createComment: post, updateComment: post, listComments: none },
        pulls: {
          async get() {
            return { data: { title: 'PR', body: '', head: { ref: 'x', sha: 'h', repo: { full_name: 'fork/r' } }, base: { ref: 'main', sha: 'b' } } };
          },
          createReview: post,
          list: none,
        },
        checks: { create: post, async listForRef() { return { data: { check_runs: [] } }; } },
        repos: { listCommits: none },
        dependabot: { listAlertsForRepo: none },
      },
      async request() { return { data: prDiff }; },
    };
    const done = { text: '[]', toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 }, stopReason: 'end' as const };
    const client = new FakeLLMClient([done, done]);
    const workspace = { async clone() { return { dir, git: simpleGit(dir), cleanup: async () => {} }; } };
    const deps = { octokit, client, token: 't', log: () => {}, workspace, scanners: [secretsScanner] } as unknown as HandlerDeps;
    await handlePrReview(deps, { owner: 'o', repo: 'r', pullNumber: 5 });

    const prompt = client.requests
      .flatMap((r) => r.messages)
      .flatMap((m) => (Array.isArray(m.content) ? m.content : [{ type: 'text' as const, text: String(m.content) }]))
      .map((c) => (c.type === 'text' ? c.text : ''))
      .join('\n');
    expect(prompt).toContain('--- notes.txt ---'); // seeding ran
    expect(posted).not.toEqual([]);
    return { prompt, published: JSON.stringify(posted) };
  }

  const expectNoLeak = (r: { prompt: string; published: string }) => {
    expect(r.prompt).not.toContain(marker);
    expect(r.prompt).not.toContain(fakeKey);
    expect(r.published).not.toContain(fakeKey.slice(0, 12));
  };

  it('does not read a path spelled by an added line', async () => {
    expectNoLeak(await review('++ ../outside.env\n++ b/../outside.env\n'));
  });

  it('does not read a path named by a file header', async () => {
    const header = 'diff --git a/../outside.env b/../outside.env\n--- a/../outside.env\n+++ b/../outside.env\n@@ -1 +1 @@\n-a\n+b\n';
    expectNoLeak(await review('second\n', undefined, (d) => d + header));
  });

  it('does not follow a symlink the pull request adds', async () => {
    expectNoLeak(await review('second\n', outside));
  });

  it.runIf(process.platform === 'linux')('does not read the environment of the server', async () => {
    const up = '../'.repeat(12);
    const { prompt } = await review(`++ ${up}proc/self/environ\n`, '/proc/self/environ');
    // Booleans, so that a failure does not print the environment it found.
    expect(/^--- (?:env\.link|\S*environ) ---$/m.test(prompt)).toBe(false);
    expect(prompt.includes('\0')).toBe(false);
  });
});
