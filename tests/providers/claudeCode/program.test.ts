import { chmodSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, it, expect } from 'vitest';
import { findClaude } from '../../../src/providers/claudeCode/program.js';
import { checkProvider, createSingleClient } from '../../../src/providers/index.js';

let dir: string;
const program = (folder: string): string => {
  mkdirSync(path.join(dir, folder), { recursive: true });
  const file = path.join(dir, folder, 'claude');
  writeFileSync(file, '#!/bin/sh\n');
  chmodSync(file, 0o755);
  return file;
};
beforeEach(() => { dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'forge-program-'))); });

describe('finding the claude program', () => {
  it('looks along PATH', () => {
    const file = program('bin');
    expect(findClaude({ PATH: `${dir}/none:${dir}/bin` })).toEqual({ file });
  });

  it('follows a link to the real program', () => {
    const file = program('real');
    mkdirSync(path.join(dir, 'bin'));
    symlinkSync(file, path.join(dir, 'bin', 'claude'));
    expect(findClaude({ PATH: `${dir}/bin` })).toEqual({ file });
  });

  it('takes the one it is told to', () => {
    const file = program('elsewhere');
    expect(findClaude({ PATH: '', FORGE_CLAUDE_BIN: file })).toEqual({ file });
  });

  it('says how to install it when there is none', () => {
    expect(findClaude({ PATH: dir }).problem).toMatch(/npm install -g @anthropic-ai\/claude-code/);
    expect(findClaude({ PATH: '', FORGE_CLAUDE_BIN: path.join(dir, 'gone') }).problem).toMatch(/FORGE_CLAUDE_BIN/);
  });

  it('will not run one that is inside the repository being worked on, which a pull request could have put there', () => {
    program('repo/node_modules/.bin');
    const env = { PATH: `${dir}/repo/node_modules/.bin`, GITHUB_WORKSPACE: `${dir}/repo` };
    expect(findClaude(env).problem).toMatch(/inside the repository/);
    expect(findClaude({ PATH: 'node_modules/.bin' }).file).toBeUndefined();
  });
});

describe('checking the setup', () => {
  it('is ready with a token and the program', () => {
    const file = program('bin');
    expect(checkProvider('claude-code', { FORGE_CLAUDE_BIN: file, CLAUDE_CODE_OAUTH_TOKEN: 'made-up' })).toMatchObject({ ok: true, satisfied: ['CLAUDE_CODE_OAUTH_TOKEN'] });
  });

  it('says what is missing, both at once', () => {
    const { ok, problems } = checkProvider('claude-code', { PATH: dir });
    expect(ok).toBe(false);
    expect(problems.join(' ')).toMatch(/CLAUDE_CODE_OAUTH_TOKEN.*claude setup-token.*npm install/s);
  });

  it('says where a Claude Code token belongs when it was given as an API key', () => {
    const { ok, problems } = checkProvider('anthropic', { ANTHROPIC_API_KEY: `sk-ant-${'oat01'}-made-up` });
    expect(ok).toBe(false);
    expect(problems.join(' ')).toMatch(/CLAUDE_CODE_OAUTH_TOKEN.*LLM_PROVIDER=claude-code/s);
    expect(problems.join(' ')).not.toContain('made-up');
  });

  it('is built by name, on the newest Opus unless told otherwise', () => {
    const env = { FORGE_CLAUDE_BIN: program('bin'), CLAUDE_CODE_OAUTH_TOKEN: 'made-up' };
    expect(createSingleClient({ provider: 'claude-code' }, {}, env)).toMatchObject({ id: 'claude-code', model: 'claude-opus-5-6', supportsVision: true });
    expect(createSingleClient({ provider: 'claude-code', model: 'haiku' }, {}, env).model).toBe('claude-haiku-5-5');
    expect(createSingleClient({ provider: 'claude-code' }, {}, { ...env, FORGE_CLAUDE_CODE_MODEL: 'claude-sonnet-5-6' }).model).toBe('claude-sonnet-5-6');
  });
});
