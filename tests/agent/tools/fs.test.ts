import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readFile, writeFile, editFile, listDir, readImage } from '../../../src/agent/tools/fs.js';
import type { ToolContext } from '../../../src/agent/tools/types.js';

let dir: string;
let ctx: ToolContext;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-fs-'));
  ctx = { cwd: dir, supportsVision: true };
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('fs tools', () => {
  it('write_file then read_file round-trips', async () => {
    await writeFile.run({ path: 'a.txt', content: 'HELLO' }, ctx);
    const out = await readFile.run({ path: 'a.txt' }, ctx);
    expect(out[0]).toEqual({ type: 'text', text: 'HELLO' });
  });

  it('write_file creates nested directories', async () => {
    await writeFile.run({ path: 'src/deep/b.txt', content: 'x' }, ctx);
    expect(await fs.readFile(path.join(dir, 'src/deep/b.txt'), 'utf8')).toBe('x');
  });

  it('edit_file replaces a unique string', async () => {
    await writeFile.run({ path: 'c.txt', content: 'one two three' }, ctx);
    await editFile.run({ path: 'c.txt', old_string: 'two', new_string: 'TWO' }, ctx);
    const out = await readFile.run({ path: 'c.txt' }, ctx);
    expect(out[0]).toEqual({ type: 'text', text: 'one TWO three' });
  });

  it('edit_file refuses a non-unique old_string', async () => {
    await writeFile.run({ path: 'd.txt', content: 'x x' }, ctx);
    await expect(
      editFile.run({ path: 'd.txt', old_string: 'x', new_string: 'y' }, ctx),
    ).rejects.toThrow(/not unique/);
  });

  it('edit_file errors when old_string is absent', async () => {
    await writeFile.run({ path: 'e.txt', content: 'abc' }, ctx);
    await expect(
      editFile.run({ path: 'e.txt', old_string: 'zzz', new_string: 'y' }, ctx),
    ).rejects.toThrow(/not found/);
  });

  it('list_dir lists entries with trailing slash for dirs', async () => {
    await writeFile.run({ path: 'f.txt', content: '1' }, ctx);
    await fs.mkdir(path.join(dir, 'sub'));
    const out = await listDir.run({ path: '.' }, ctx);
    expect(out[0]).toEqual({ type: 'text', text: 'f.txt\nsub/' });
  });

  it('read_image returns an image part and base64 for a png', async () => {
    // 1x1 transparent PNG
    const pngB64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    await fs.writeFile(path.join(dir, 'pic.png'), Buffer.from(pngB64, 'base64'));
    const out = await readImage.run({ path: 'pic.png' }, ctx);
    expect(out[0]).toMatchObject({ type: 'image', mime: 'image/png' });
    expect((out[0] as { dataB64: string }).dataB64).toBe(pngB64);
  });

  it('read_image refuses when vision is unsupported', async () => {
    await fs.writeFile(path.join(dir, 'pic.png'), Buffer.from('x'));
    await expect(
      readImage.run({ path: 'pic.png' }, { cwd: dir, supportsVision: false }),
    ).rejects.toThrow(/does not support images/);
  });

  it('rejects path traversal outside the workspace', async () => {
    await expect(readFile.run({ path: '../escape.txt' }, ctx)).rejects.toThrow(/escapes the workspace/);
  });
});

// A checked-out pull request can contain symlinks. A name inside the workspace
// that points outside it must not let the tools read or write the target.
describe('fs tools refuse symlinks that leave the workspace', () => {
  let outside: string;
  let secret: string;

  beforeEach(async () => {
    outside = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-outside-'));
    secret = path.join(outside, 'secret.txt');
    await fs.writeFile(secret, 'HOST-SECRET');
  });
  afterEach(async () => {
    await fs.rm(outside, { recursive: true, force: true });
  });

  it('read_file does not read a file outside through a symlink', async () => {
    await fs.mkdir(path.join(dir, 'docs'));
    await fs.symlink(secret, path.join(dir, 'docs/notes.md'));
    await expect(readFile.run({ path: 'docs/notes.md' }, ctx)).rejects.toThrow(/escapes the workspace/);
  });

  it('read_file does not read through a symlinked directory outside', async () => {
    await fs.symlink(outside, path.join(dir, 'vendor'));
    await expect(readFile.run({ path: 'vendor/secret.txt' }, ctx)).rejects.toThrow(/escapes the workspace/);
  });

  it('read_image does not read a file outside through a symlink', async () => {
    await fs.symlink(secret, path.join(dir, 'pic.png'));
    await expect(readImage.run({ path: 'pic.png' }, ctx)).rejects.toThrow(/escapes the workspace/);
  });

  it('list_dir does not list a directory outside through a symlink', async () => {
    await fs.symlink(outside, path.join(dir, 'vendor'));
    await expect(listDir.run({ path: 'vendor' }, ctx)).rejects.toThrow(/escapes the workspace/);
  });

  it('write_file does not overwrite a file outside through a symlink', async () => {
    await fs.symlink(secret, path.join(dir, 'out.txt'));
    await expect(writeFile.run({ path: 'out.txt', content: 'PWNED' }, ctx)).rejects.toThrow(/escapes the workspace/);
    expect(await fs.readFile(secret, 'utf8')).toBe('HOST-SECRET');
  });

  it('write_file does not create a file outside through a dangling symlink', async () => {
    const target = path.join(outside, 'created.txt');
    await fs.symlink(target, path.join(dir, 'new.txt'));
    await expect(writeFile.run({ path: 'new.txt', content: 'PWNED' }, ctx)).rejects.toThrow(/escapes the workspace/);
    await expect(fs.access(target)).rejects.toThrow();
  });

  it('write_file does not create a new file under a symlinked directory outside', async () => {
    await fs.symlink(outside, path.join(dir, 'vendor'));
    await expect(
      writeFile.run({ path: 'vendor/deep/new.txt', content: 'PWNED' }, ctx),
    ).rejects.toThrow(/escapes the workspace/);
    await expect(fs.access(path.join(outside, 'deep'))).rejects.toThrow();
  });

  it('edit_file does not edit a file outside through a symlink', async () => {
    await fs.symlink(secret, path.join(dir, 'e.txt'));
    await expect(
      editFile.run({ path: 'e.txt', old_string: 'HOST', new_string: 'PWNED' }, ctx),
    ).rejects.toThrow(/escapes the workspace/);
    expect(await fs.readFile(secret, 'utf8')).toBe('HOST-SECRET');
  });

  it('still follows a symlink that stays inside the workspace', async () => {
    await writeFile.run({ path: 'real.txt', content: 'INSIDE' }, ctx);
    await fs.symlink(path.join(dir, 'real.txt'), path.join(dir, 'alias.txt'));
    expect((await readFile.run({ path: 'alias.txt' }, ctx))[0]).toEqual({ type: 'text', text: 'INSIDE' });
    await writeFile.run({ path: 'alias.txt', content: 'EDITED' }, ctx);
    expect(await fs.readFile(path.join(dir, 'real.txt'), 'utf8')).toBe('EDITED');
  });

  it('works when the workspace root itself is reached through a symlink', async () => {
    const link = path.join(outside, 'ws-link');
    await fs.symlink(dir, link);
    const linked: ToolContext = { cwd: link, supportsVision: true };
    await writeFile.run({ path: 'sub/x.txt', content: 'OK' }, linked);
    expect((await readFile.run({ path: 'sub/x.txt' }, linked))[0]).toEqual({ type: 'text', text: 'OK' });
  });
});
