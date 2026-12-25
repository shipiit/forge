import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadRepoInstructions } from '../../src/github/conventions.js';

let dir: string;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-inc-')); });
afterEach(() => fs.rm(dir, { recursive: true, force: true }));
async function put(file: string, text: string) {
  await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
  await fs.writeFile(path.join(dir, file), text);
}
const rules = async (changed: string[] = []) => (await loadRepoInstructions(dir, changed)).reviewInstructions;

describe('@file in REVIEW.md', () => {
  it('brings in the file, where the line was', async () => {
    await put('REVIEW.md', 'FIRST\n@docs/style.md\n- @docs/api.md\nLAST');
    await put('docs/style.md', 'STYLE');
    await put('docs/api.md', 'API');
    expect(await rules()).toMatch(/^FIRST\n[^]*docs\/style\.md[^]*STYLE[^]*docs\/api\.md[^]*API[^]*\nLAST$/);
  });
  it('has room of its own beside the rules', async () => {
    await put('REVIEW.md', `${'r'.repeat(7000)}\n@big.md`);
    await put('big.md', 'b'.repeat(7000));
    expect(await rules()).toContain('b'.repeat(7000));
  });
  it('stops at one level, and at a limit', async () => {
    await put('REVIEW.md', '@a.md');
    await put('a.md', `@b.md\n${'a'.repeat(40_000)}`);
    await put('b.md', 'SECOND_LEVEL');
    const text = await rules();
    expect(text).not.toContain('SECOND_LEVEL');
    expect(text.length).toBeLessThan(20_000);
  });
  it('takes no more than eight', async () => {
    await put('REVIEW.md', Array.from({ length: 9 }, (_, i) => `@f${i}.md`).join('\n'));
    for (let i = 0; i < 9; i++) await put(`f${i}.md`, `BODY${i}`);
    const text = await rules();
    expect(text).toContain('BODY7');
    expect(text).not.toContain('BODY8');
  });
  it('leaves a person, a missing file and a sentence as they are', async () => {
    await put('REVIEW.md', '@alice\n@gone.md\nAsk @docs/style.md first');
    await put('docs/style.md', 'STYLE');
    expect(await rules()).toBe('@alice\n@gone.md\nAsk @docs/style.md first');
  });
  it('never leaves the repository', async () => {
    const outside = path.join(path.dirname(dir), `${path.basename(dir)}-secret.md`);
    await fs.writeFile(outside, 'OUTSIDE');
    await fs.symlink(outside, path.join(dir, 'link.md'));
    await put('REVIEW.md', `@../${path.basename(outside)}\n@${outside}\n@link.md`);
    expect(await rules()).not.toContain('OUTSIDE');
    await fs.rm(outside);
  });
  it('is for the root file only', async () => {
    await put('api/REVIEW.md', '@style.md');
    await put('style.md', 'STYLE');
    await put('api/style.md', 'STYLE');
    expect(await rules(['api/a.ts'])).not.toContain('STYLE');
  });
});
