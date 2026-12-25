import { mkdtempSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { beforeEach, describe, it, expect } from 'vitest';
import { mergeEnv } from '../src/setup.js';
import { runSetup, type Terminal } from '../src/setup/wizard.js';
import { renderWorkflow } from '../src/setup/workflow.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'forge-wizard-')); });
const read = (file: string) => fs.readFile(path.join(dir, file), 'utf8');

/** Answers in order, and everything that was shown. */
function person(...answers: string[]) {
  const shown: string[] = [];
  const hidden: string[] = [];
  const terminal: Terminal = {
    say: (t) => { shown.push(t); },
    ask: async (q, opts) => {
      shown.push(q);
      const answer = answers.shift();
      if (answer === undefined) throw new Error(`Nobody answered: ${q}`);
      if (opts?.hidden) hidden.push(answer);
      return answer;
    },
    close: () => {},
  };
  return { terminal, hidden, text: () => shown.join('\n'), left: () => answers };
}
const works = async () => ({ ok: true, detail: 'claude-opus-5-6' });
const go = (p: ReturnType<typeof person>, over: Partial<Parameters<typeof runSetup>[0]> = {}) =>
  runSetup({ dir, terminal: p.terminal, env: { PATH: '' }, tryOut: works, ...over });

describe('setting up on this machine', () => {
  it('asks what, where and the token, and nothing else', async () => {
    const p = person('1', '1', 'made-up-token', '');
    await go(p);
    expect(await read('.env')).toMatch(/LLM_PROVIDER=claude-code\nCLAUDE_CODE_OAUTH_TOKEN=made-up-token/);
    expect(p.left()).toEqual([]);
    expect((await fs.stat(path.join(dir, '.env'))).mode & 0o777).toBe(0o600);
    expect(await read('.gitignore')).toContain('.env');
  });

  it('never shows the token', async () => {
    const p = person('1', '1', 'made-up-token', '');
    await go(p);
    expect(p.hidden).toEqual(['made-up-token']);
    expect(p.text()).not.toContain('made-up-token');
  });

  it('takes the model by its short name', async () => {
    await go(person('claude-code', '1', 'made-up-token', 'sonnet'));
    expect(await read('.env')).toContain('FORGE_CLAUDE_CODE_MODEL=claude-sonnet-5-6');
  });

  it('keeps everything else that was in .env', async () => {
    await fs.writeFile(path.join(dir, '.env'), '# my app\nAPP_ID=12\nPRIVATE_KEY="-----BEGIN\nabc\n-----END"\nLLM_PROVIDER=openai\nOPENAI_API_KEY=old\n');
    await go(person('1', '1', 'made-up-token', ''));
    const env = await read('.env');
    expect(env).toContain('# my app\nAPP_ID=12\nPRIVATE_KEY="-----BEGIN\nabc\n-----END"\nLLM_PROVIDER=claude-code\nOPENAI_API_KEY=old\n');
    expect(env.match(/LLM_PROVIDER/g)).toHaveLength(1);
  });

  it('keeps a key that is already set when the answer is empty', async () => {
    const p = person('anthropic', '1', '', '');
    await go(p, { env: { PATH: '', ANTHROPIC_API_KEY: 'made-up-old' } });
    expect(p.text()).toMatch(/Enter keeps the one you have/);
    expect(await read('.env')).not.toContain('ANTHROPIC_API_KEY');
  });

  it('asks again when there is no key at all', async () => {
    await go(person('anthropic', '1', '', 'made-up-key', ''));
    expect(await read('.env')).toContain('ANTHROPIC_API_KEY=made-up-key');
  });

  it('asks again for a choice that is not on the list', async () => {
    const p = person('banana', '3', '7', '1', 'made-up-key', '');
    await go(p);
    expect(await read('.env')).toContain('LLM_PROVIDER=openai');
  });

  it('says it works, and what to do next', async () => {
    const p = person('1', '1', 'made-up-token', '');
    await go(p);
    expect(p.text()).toMatch(/✅.*claude-opus-5-6/);
    expect(p.text()).toMatch(/forge start/);
  });

  it('says what went wrong and keeps what was typed', async () => {
    const p = person('1', '1', 'made-up-token', '');
    await go(p, { tryOut: async () => ({ ok: false, detail: 'Claude Code could not sign in.' }) });
    expect(p.text()).toMatch(/❌ Claude Code could not sign in\./);
    expect(await read('.env')).toContain('CLAUDE_CODE_OAUTH_TOKEN');
  });

  it('says whom a Claude Code token is for, and how to get the program', async () => {
    const p = person('1', '1', 'made-up-token', '');
    await go(p);
    expect(p.text()).toMatch(/your own repositories/);
    expect(p.text()).toMatch(/npm install -g @anthropic-ai\/claude-code/);
  });

  it.each([
    ['gemini', ['made-up-key', ''], /LLM_PROVIDER=gemini\nGEMINI_API_KEY=made-up-key/],
    ['bedrock', ['', ''], /LLM_PROVIDER=bedrock\nAWS_REGION=us-east-1\nBEDROCK_MODEL_ID=openai\.gpt-oss-120b-1:0/],
    ['ollama', ['qwen3'], /LLM_PROVIDER=ollama\nOLLAMA_MODEL=qwen3/],
  ])('sets up %s', async (provider, answers, expected) => {
    await go(person(provider, '1', ...answers));
    expect(await read('.env')).toMatch(expected);
  });
});

describe('setting up in GitHub Actions', () => {
  it('writes the workflow and asks for no secret', async () => {
    const p = person('1', '2');
    await go(p);
    expect(await read('.github/workflows/forge.yml')).toBe(renderWorkflow('claude-code'));
    expect(p.text()).toMatch(/gh secret set CLAUDE_CODE_OAUTH_TOKEN/);
    await expect(read('.env')).rejects.toThrow();
  });

  it('leaves a workflow that is already there alone', async () => {
    await fs.mkdir(path.join(dir, '.github/workflows'), { recursive: true });
    await fs.writeFile(path.join(dir, '.github/workflows/forge.yml'), 'mine');
    const p = person('1', '2');
    await go(p);
    expect(await read('.github/workflows/forge.yml')).toBe('mine');
    expect(p.text()).toMatch(/already there/);
  });

  it('does not offer a model on this machine to a runner', async () => {
    const p = person('ollama', '2', 'llama3.1');
    await go(p);
    expect(p.text()).toMatch(/runs on this machine/);
  });

  it.each(['claude-code', 'anthropic', 'openai', 'gemini', 'vertex', 'bedrock'] as const)('is a workflow the Action understands, for %s', async (provider) => {
    const doc = yaml.load(renderWorkflow(provider)) as { permissions: Record<string, string>; on: Record<string, unknown>; jobs: { forge: { steps: Array<{ with: Record<string, string> }> } } };
    const inputs = Object.keys((yaml.load(await fs.readFile('action.yml', 'utf8')) as { inputs: Record<string, unknown> }).inputs);
    const step = doc.jobs.forge.steps.at(-1)!;
    expect(step.with.provider).toBe(provider);
    for (const name of Object.keys(step.with)) expect(inputs).toContain(name);
    expect(doc.permissions).toMatchObject({ contents: 'write', 'pull-requests': 'write', issues: 'write', checks: 'write' });
    expect(Object.keys(doc.on)).toEqual(expect.arrayContaining(['issues', 'issue_comment', 'pull_request', 'pull_request_review_comment']));
  });
});

describe('changing .env', () => {
  it('quotes a value the file could not hold as it is', () => {
    expect(mergeEnv('', { A: 'x #y', B: 'plain' })).toBe('A="x #y"\nB=plain\n');
  });
  it('puts a value with a dollar sign in as it is', () => {
    expect(mergeEnv('A=1\n', { A: 'x$&y' })).toBe('A=x$&y\n');
  });
  it('leaves a commented line and adds a real one', () => {
    expect(mergeEnv('# A=old', { A: '1' })).toBe('# A=old\nA=1\n');
  });
});
