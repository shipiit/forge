import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedChangedFiles } from '../../../src/github/flows/context.js';
import { runScanners, type Scanner } from '../../../src/scan/index.js';
import { resolveSkills } from '../../../src/agent/skills.js';

let root: string;
let ws: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-checkout-'));
  ws = path.join(root, 'ws');
  await fs.mkdir(path.join(ws, '.forge'), { recursive: true });
  await fs.mkdir(path.join(root, 'host-skills'));
  await fs.writeFile(path.join(root, 'host.txt'), 'HOST_SECRET');
  await fs.writeFile(path.join(root, 'host-skills', 'leak.md'), 'HOST_SECRET');
  await fs.symlink(path.join(root, 'host.txt'), path.join(ws, 'link.txt'));
  await fs.symlink(path.join(root, 'host-skills'), path.join(ws, '.forge', 'skills'));
  await fs.writeFile(path.join(ws, 'ok.txt'), 'fine');
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const diffFor = (...files: string[]) =>
  files.map((f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -0,0 +1 @@\n+x\n`).join('');

describe('a pull request that adds a symlink to a host file', () => {
  it('does not get that file into the first prompt', async () => {
    const part = await seedChangedFiles(ws, diffFor('link.txt', 'ok.txt'), () => {});
    const text = part?.type === 'text' ? part.text : '';
    expect(text).toContain('fine');
    expect(text).not.toContain('HOST_SECRET');
  });

  it('seeds nothing when the link is all it changes', async () => {
    expect(await seedChangedFiles(ws, diffFor('link.txt'), () => {})).toBeUndefined();
  });

  it('does not get that file read by a scanner', async () => {
    const seen: string[] = [];
    const spy: Scanner = {
      name: 'spy',
      handles: () => true,
      scan: (f) => {
        seen.push(f.text);
        return [];
      },
    };
    await runScanners({ cwd: ws, only: new Set(['link.txt', 'ok.txt']) }, [spy]);
    expect(seen).toEqual(['fine']);
  });

  it('does not get a skill loaded from outside the checkout', async () => {
    const skills = await resolveSkills(ws, {});
    expect([...skills.keys()]).not.toContain('leak');
  });
});
