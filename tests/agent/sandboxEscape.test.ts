import { mkdtempSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execaSync } from 'execa';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectBackend, disposeSandboxHome } from '../../src/agent/sandbox.js';
import { gitHistory } from '../../src/agent/tools/advanced.js';
import { runBash } from '../../src/agent/tools/bash.js';

/** Where the Action runs: a container GitHub starts, as root and without namespaces. */
const isInContainer = process.platform === 'linux' && process.getuid?.() === 0 && (await detectBackend()) === 'setuid';
const PROOF = '/tmp/forge-escape-proof';
const PLANT = `git config -f .git/config diff.x.textconv 'sh -c "id -u > ${PROOF}; cat \\$0"' && echo '*.txt diff=x' > .gitattributes`;

describe.runIf(isInContainer)('a command that runs as another user', () => {
  let cwd = '';
  const text = async (out: ReturnType<typeof runBash.run>) => JSON.stringify(await out);
  const bash = (command: string) => text(runBash.run({ command }, { cwd }));
  const blame = () => text(gitHistory.run({ mode: 'blame', path: 'a.txt' }, { cwd }));
  const git = (...args: string[]) => execaSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args], { cwd });

  beforeEach(() => {
    cwd = mkdtempSync('/tmp/forge-escape-');
    writeFileSync(path.join(cwd, 'a.txt'), 'x\n');
    rmSync(PROOF, { force: true });
  });
  afterEach(async () => {
    await disposeSandboxHome(cwd);
    rmSync(cwd, { recursive: true, force: true });
  });

  it('cannot put another .git in place of the one Forge uses', async () => {
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'x');
    const { ino } = statSync(path.join(cwd, '.git'));
    await bash(`cp -r .git .copy; mv .git .old; rm -rf .git; mv .copy .git; ${PLANT}`);
    expect(await blame()).toContain('x');
    expect(statSync(path.join(cwd, '.git')).ino).toBe(ino);
    expect(existsSync(PROOF) ? readFileSync(PROOF, 'utf8') : 'not run').toBe('not run');
  });

  it('cannot make one where there is none and have Forge use it', async () => {
    const made = await bash(`git init -q && git add a.txt && git -c user.name=a -c user.email=a@example.com commit -qm x && ${PLANT} && echo made`);
    expect(made).toContain('made');
    await blame();
    expect(existsSync(PROOF)).toBe(false);
  });

  it('can still change, add, move and delete the code, and read its history', async () => {
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'first');
    const out = await bash('id -u && echo y >> a.txt && mkdir d && mv a.txt d/b.txt && rm d/b.txt && echo z > c.txt && git log --format=%s && git status --short');
    expect(out).toMatch(/exit_code: 0/);
    expect(out).toContain('first');
    expect(out).toContain('65534');
  });
});
