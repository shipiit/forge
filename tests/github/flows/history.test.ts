import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { simpleGit } from 'simple-git';
import { handleHistory } from '../../../src/github/handlers.js';
import { DIFF, pullRequest, say } from '../../helpers/pullRequest.js';

let outside: string;
let dir: string;
beforeEach(async () => {
  outside = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-out-'));
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-in-'));
  await fs.writeFile(path.join(outside, 'secret.md'), 'HOST_SECRET\n');
});
afterEach(() => Promise.all([outside, dir].map((d) => fs.rm(d, { recursive: true, force: true }))));

const entry = JSON.stringify({ summary: 'It changed.', areas: ['a'] });
async function record(historyPath: string, historyMode: 'single' | 'per_commit' = 'single') {
  const pr = pullRequest({ changed: DIFF, chat: () => say(entry), deps: { historyPath, historyMode } });
  pr.deps.workspace!.clone = async () => ({ dir, git: simpleGit(dir), cleanup: async () => {} });
  await handleHistory(pr.deps, { owner: 'o', repo: 'r', defaultBranch: 'main', pullNumber: 1, ref: 'main', title: 'T', date: '2026-01-02' });
  return pr;
}

describe('the change-history document', () => {
  it('is written inside the repository', async () => {
    const pr = await record('docs/HISTORY.md');
    expect(await fs.readFile(path.join(dir, 'docs/HISTORY.md'), 'utf8')).toContain('It changed.');
    expect(pr.seen.prs).toHaveLength(1);
  });

  it('is never read or written through a link that leaves it', async () => {
    await fs.symlink(path.join(outside, 'secret.md'), path.join(dir, 'HISTORY.md'));
    await fs.symlink(outside, path.join(dir, 'docs'));
    for (const [p, mode] of [['HISTORY.md', 'single'], ['docs', 'per_commit'], ['../x.md', 'single']] as const) {
      await expect(record(p, mode), p).rejects.toThrow(/escapes the workspace/);
    }
    expect(await fs.readdir(outside)).toEqual(['secret.md']);
    expect(await fs.readFile(path.join(outside, 'secret.md'), 'utf8')).toBe('HOST_SECRET\n');
  });
});
