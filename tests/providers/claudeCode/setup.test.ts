import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { readActionInputs } from '../../../src/actionInputs.js';
import { buildDoctorReport, renderDoctorReport } from '../../../src/doctor.js';
import { installClaude } from '../../../src/providers/claudeCode/install.js';
import { chooseProvider } from '../../../src/providers/index.js';
import { buildEnvContent } from '../../../src/setup.js';

const token = { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-token-for-tests' };

describe('which provider is used', () => {
  it.each([
    ['the one that was asked for', 'openai', token, 'openai'],
    ['the API when nothing is set', undefined, {}, 'anthropic'],
    ['Claude Code when only its token is set', undefined, token, 'claude-code'],
    ["Claude Code over the Action's default, which nobody chose", 'anthropic', token, 'claude-code'],
    ['the API when there is a key as well', undefined, { ...token, ANTHROPIC_API_KEY: 'made-up' }, 'anthropic'],
    ['the API when a key was given for it', 'anthropic', { ...token, ANTHROPIC_API_KEY: 'made-up' }, 'anthropic'],
  ])('is %s', (_, asked, env, expected) => expect(chooseProvider(asked, env)).toBe(expected));

  it('is what the doctor reports', () => {
    const report = buildDoctorReport({ ...token, PATH: '' });
    expect(report.active).toBe('claude-code');
    expect(renderDoctorReport(report)).toMatch(/claude-code\s+The claude program is not installed/);
    expect(renderDoctorReport(report)).not.toContain('made-up');
  });
});

it('is read from the workflow', () => {
  const env: NodeJS.ProcessEnv = { 'INPUT_CLAUDE-CODE-OAUTH-TOKEN': 'made-up', 'INPUT_CLAUDE-CODE-VERSION': '2.1.354', 'INPUT_EFFORT': 'high' };
  expect(readActionInputs(env).claudeCodeVersion).toBe('2.1.354');
  expect(env).toMatchObject({ CLAUDE_CODE_OAUTH_TOKEN: 'made-up', FORGE_EFFORT: 'high' });
});

it('is written by forge setup', () => {
  expect(buildEnvContent({ provider: 'claude-code', token: 'made-up' })).toContain('LLM_PROVIDER=claude-code\nCLAUDE_CODE_OAUTH_TOKEN=made-up\n');
});

describe('installing Claude Code in a workflow', () => {
  /** An `npm` that notes how it was called and, unless told to fail, leaves a program where npm would. */
  function npm(fail = false) {
    const bin = mkdtempSync(path.join(os.tmpdir(), 'forge-npm-'));
    writeFileSync(
      path.join(bin, 'npm'),
      `#!/bin/sh\necho "$@" > ${bin}/args\nenv > ${bin}/env\n${fail ? 'echo "npm error 404 no such version" >&2; exit 1' : 'while [ "$1" != "--prefix" ]; do shift; done\nmkdir -p "$2/bin" && printf "#!/bin/sh\\n" > "$2/bin/claude" && chmod +x "$2/bin/claude"'}\n`,
    );
    chmodSync(path.join(bin, 'npm'), 0o755);
    return { env: { ...token, GITHUB_TOKEN: 'made-up', PATH: `${bin}:/usr/bin:/bin` }, read: (f: string) => readFileSync(path.join(bin, f), 'utf8') };
  }

  it('gets exactly the version the workflow names, and shows npm no credential', async () => {
    const { env, read } = npm();
    const file = await installClaude('2.1.354', env);
    expect(file).toMatch(/bin\/claude$/);
    expect(read('args')).toContain('@anthropic-ai/claude-code@2.1.354');
    expect(read('env')).not.toMatch(/made-up|TOKEN/);
  });

  it.each(['latest', '^2.1.0', '2.1', '2.1.354 --registry=http://x', ''])('refuses "%s", which is not one version', async (version) => {
    await expect(installClaude(version, npm().env)).rejects.toThrow(/exact version/);
  });

  it('says why it failed', async () => {
    await expect(installClaude('2.1.999', npm(true).env)).rejects.toThrow(/npm error 404/);
  });
});
