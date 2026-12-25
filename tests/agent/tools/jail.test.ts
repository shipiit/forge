import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execa } from 'execa';
import { readFile, writeFile, editFile, listDir, readImage } from '../../../src/agent/tools/fs.js';
import { glob, gitHistory, multiEdit } from '../../../src/agent/tools/advanced.js';
import { search } from '../../../src/agent/tools/search.js';
import type { ToolContext } from '../../../src/agent/tools/types.js';
import type { ContentPart } from '../../../src/providers/types.js';

let root: string;
let dir: string;
let outside: string;
let ctx: ToolContext;

const text = (parts: ContentPart[]): string =>
  parts.map((p) => (p.type === 'text' ? p.text : p.type === 'tool_result' ? p.content : '')).join('\n');

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-jail-'));
  dir = path.join(root, 'ws');
  outside = path.join(root, 'outside');
  await fs.mkdir(path.join(dir, '.git'), { recursive: true });
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'secret.txt'), 'HOST_SECRET');
  await fs.writeFile(path.join(outside, 'secret.png'), 'HOST_SECRET');
  await fs.writeFile(path.join(dir, '.git', 'config'), 'url = https://x-access-token:TOKEN@github.com/o/r');
  await fs.writeFile(path.join(dir, 'a.txt'), 'inside');
  await fs.symlink(path.join(outside, 'secret.txt'), path.join(dir, 'link.txt'));
  await fs.symlink(path.join(outside, 'secret.png'), path.join(dir, 'link.png'));
  await fs.symlink(outside, path.join(dir, 'linkdir'));
  await fs.symlink(path.join(outside, 'created.txt'), path.join(dir, 'dangling.txt'));
  await fs.symlink('a.txt', path.join(dir, 'inner.txt'));
  await fs.symlink('.git/config', path.join(dir, 'gitlink.txt'));
  ctx = { cwd: dir, supportsVision: true };
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('a symlink out of the workspace', () => {
  it.each([
    ['read_file', () => readFile.run({ path: 'link.txt' }, ctx)],
    ['read_file through a linked directory', () => readFile.run({ path: 'linkdir/secret.txt' }, ctx)],
    ['read_image', () => readImage.run({ path: 'link.png' }, ctx)],
    ['list_dir', () => listDir.run({ path: 'linkdir' }, ctx)],
    ['edit_file', () => editFile.run({ path: 'link.txt', old_string: 'HOST', new_string: 'X' }, ctx)],
    ['multi_edit', () => multiEdit.run({ path: 'link.txt', edits: [{ old_string: 'HOST', new_string: 'X' }] }, ctx)],
    ['write_file', () => writeFile.run({ path: 'link.txt', content: 'X' }, ctx)],
    ['write_file to a new file in a linked directory', () => writeFile.run({ path: 'linkdir/new.txt', content: 'X' }, ctx)],
    ['write_file through a dangling link', () => writeFile.run({ path: 'dangling.txt', content: 'X' }, ctx)],
  ])('is refused by %s', async (_name, call) => {
    await expect(call()).rejects.toThrow(/escapes the workspace/);
    expect(await fs.readFile(path.join(outside, 'secret.txt'), 'utf8')).toBe('HOST_SECRET');
    expect((await fs.readdir(outside)).sort()).toEqual(['secret.png', 'secret.txt']);
  });

  it('still allows a link that stays inside', async () => {
    expect(text(await readFile.run({ path: 'inner.txt' }, ctx))).toBe('inside');
  });
});

describe("git's own files", () => {
  it.each(['.git/config', './.git/config', '.GIT/config', 'gitlink.txt', 'sub/.git/hooks/pre-commit'])(
    'cannot be read or written through %s',
    async (p) => {
      await expect(readFile.run({ path: p }, ctx)).rejects.toThrow(/git metadata/);
      await expect(writeFile.run({ path: p, content: 'x' }, ctx)).rejects.toThrow(/git metadata/);
    },
  );

  it('does not confuse .github or .gitignore with .git', async () => {
    await writeFile.run({ path: '.github/workflows/ci.yml', content: 'on: push' }, ctx);
    await writeFile.run({ path: '.gitignore', content: 'dist' }, ctx);
    expect(text(await readFile.run({ path: '.gitignore' }, ctx))).toBe('dist');
  });
});

describe('edits are literal', () => {
  const tricky = "s.replace(/x/g, '\\\\$&'); // $$ $' $` $1";

  it('edit_file writes the replacement exactly as given', async () => {
    await fs.writeFile(path.join(dir, 'e.ts'), 'before OLD after');
    await editFile.run({ path: 'e.ts', old_string: 'OLD', new_string: tricky }, ctx);
    expect(await fs.readFile(path.join(dir, 'e.ts'), 'utf8')).toBe(`before ${tricky} after`);
  });

  it('multi_edit writes every replacement exactly as given', async () => {
    await fs.writeFile(path.join(dir, 'm.ts'), 'ONE TWO');
    await multiEdit.run({ path: 'm.ts', edits: [{ old_string: 'ONE', new_string: tricky }, { old_string: 'TWO', new_string: '$&$&' }] }, ctx);
    expect(await fs.readFile(path.join(dir, 'm.ts'), 'utf8')).toBe(`${tricky} $&$&`);
  });

  it('refuses an empty old_string instead of inserting at the top', async () => {
    await expect(editFile.run({ path: 'a.txt', old_string: '', new_string: 'x' }, ctx)).rejects.toThrow();
    await expect(multiEdit.run({ path: 'a.txt', edits: [{ old_string: '', new_string: 'x' }] }, ctx)).rejects.toThrow();
  });
});

describe('glob', () => {
  it('returns nothing outside the workspace or inside .git', async () => {
    for (const pattern of ['../outside/*', 'linkdir/*', '.git/*', `${outside}/*`]) {
      const out = text(await glob.run({ pattern }, ctx));
      expect(out, pattern).toBe('(no matching files)');
    }
    expect(text(await glob.run({ pattern: '*.txt' }, ctx))).toContain('a.txt');
  });
});

describe('a pattern or path that looks like an option', () => {
  /** A stand-in binary that records its arguments, first on PATH. */
  async function withFake(name: string, fn: () => Promise<unknown>): Promise<string[]> {
    const bin = path.join(root, 'bin');
    const log = path.join(root, 'argv');
    await fs.mkdir(bin, { recursive: true });
    await fs.writeFile(path.join(bin, name), `#!/bin/sh\n[ "$1" = "--version" ] && exit 0\nfor a in "$@"; do printf '%s\\n' "$a"; done > '${log}'\n`, { mode: 0o755 });
    const before = process.env.PATH;
    process.env.PATH = `${bin}:${before}`;
    try {
      await fn();
    } finally {
      process.env.PATH = before;
    }
    return (await fs.readFile(log, 'utf8')).trim().split('\n');
  }

  it('is passed to ripgrep as a pattern, never as a flag', async () => {
    const argv = await withFake('rg', () => search.run({ pattern: '--pre=./evil.sh' }, ctx));
    expect(argv).toContain('--no-config');
    expect(argv.slice(-4)).toEqual(['-e', '--pre=./evil.sh', '--', '.']);
  });

  it('is passed to git blame as a path, never as a flag', async () => {
    const argv = await withFake('git', () => gitHistory.run({ mode: 'blame', path: '--contents=x' }, ctx));
    expect(argv.slice(-2)).toEqual(['--', '--contents=x']);
  });

  it('leaves an ordinary git_history call working', async () => {
    const repo = path.join(root, 'repo');
    await fs.mkdir(repo);
    const git = (...a: string[]) => execa('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo });
    await git('init', '-q');
    await fs.writeFile(path.join(repo, 'f.txt'), 'x\n');
    await git('add', '-A');
    await git('commit', '-qm', 'first');
    const out = text(await gitHistory.run({ mode: 'log' }, { cwd: repo, supportsVision: false }));
    expect(out).toContain('first');
  });
});
