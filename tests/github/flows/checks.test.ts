import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execa } from 'execa';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { installDependencies, runProjectTests } from '../../../src/github/flows/checks.js';
import { commitAll } from '../../../src/github/workspace.js';
import { gitEnv, safeGit } from '../../../src/github/gitSafe.js';
import { pullRequest, say } from '../../helpers/pullRequest.js';

let dir: string;
const put = async (file: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
  await fs.writeFile(path.join(dir, file), text);
};
const deps = (testCommand?: string) => ({ ...pullRequest({ chat: () => say('') }).deps, ...(testCommand ? { testCommand } : {}) });
const committed = async (): Promise<string[]> => {
  const git = safeGit(gitEnv({ dir }), dir);
  await git.addConfig('user.name', 't');
  await git.addConfig('user.email', 't@x');
  await commitAll({ dir, git, cleanup: async () => {} }, 'm');
  return (await git.raw(['show', '--name-only', '--format=', 'HEAD'])).split('\n').filter(Boolean).sort();
};

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'forge-checks-')));
  await put('package.json', '{"name":"x","version":"1.0.0"}');
  await execa('git', ['init', '-q'], { cwd: dir });
  await execa('git', ['add', '-A'], { cwd: dir });
  await execa('git', ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-qm', 'base'], { cwd: dir });
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('what installing and testing leave behind', () => {
  it('is not committed: a lockfile the project never had', async () => {
    await installDependencies(deps(), dir);
    await expect(fs.stat(path.join(dir, 'package-lock.json'))).resolves.toBeTruthy();
    await put('fix.js', '1');
    expect(await committed()).toEqual(['fix.js']);
  });

  it('is not committed: files a test run writes, whatever their names', async () => {
    await put('fix.js', '1');
    await runProjectTests(deps('mkdir -p out && echo 1 > out/report.txt && echo 1 > "a [b]*.log" && echo 1 > "#x"'), dir);
    expect(await committed()).toEqual(['fix.js']);
  });

  it('leaves the change alone when a test run touches it', async () => {
    await put('lib/new.js', '1');
    await runProjectTests(deps('echo 2 > lib/new.js; echo 1 > lib/cache.tmp'), dir);
    expect(await committed()).toEqual(['lib/new.js']);
  });

  it('works where there is no repository', async () => {
    await fs.rm(path.join(dir, '.git'), { recursive: true });
    expect(await runProjectTests(deps('true'), dir)).toMatchObject({ passed: true });
  });
});
