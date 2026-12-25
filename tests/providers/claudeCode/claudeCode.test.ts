import { existsSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { runAgent } from '../../../src/agent/loop.js';
import type { Tool } from '../../../src/agent/tools/types.js';
import { ClaudeCodeAdapter } from '../../../src/providers/claudeCode/index.js';
import { FakeLLMClient } from '../../../src/providers/fake.js';
import { FallbackClient } from '../../../src/providers/fallback.js';
import type { ContentPart, LLMClient, ProviderId } from '../../../src/providers/types.js';
import { isRunning, standIn, type Script } from './standIn.js';

const tool = (name: string, run: Tool['run'] = async () => [{ type: 'text', text: `${name} ran` }]): Tool => ({
  spec: { name, description: `does ${name}`, parameters: { type: 'object', properties: { q: { type: 'string' } } } },
  run,
});

async function converse(script: Script, opts: { tools?: Tool[]; content?: ContentPart[]; maxIterations?: number; wrap?: (c: LLMClient) => LLMClient; accept?: (t: string) => string | undefined; env?: NodeJS.ProcessEnv } = {}) {
  const claude = standIn(script);
  const adapter = new ClaudeCodeAdapter({ env: { ...claude.env, ...opts.env } });
  const run = runAgent({
    client: opts.wrap?.(adapter) ?? adapter,
    system: 'You review code.',
    initialContent: opts.content ?? [{ type: 'text', text: 'Review this.' }],
    tools: opts.tools ?? [tool('read_file'), tool('grep')],
    limits: { maxIterations: opts.maxIterations ?? 8, maxOutputTokens: 1000 },
    cwd: '/',
    ...(opts.accept ? { accept: opts.accept } : {}),
  });
  return { claude, adapter, run };
}

describe('a run on Claude Code', () => {
  it('answers', async () => {
    const { run } = await converse({ turns: [[{ text: 'All good.' }]] });
    expect(await run).toMatchObject({ finalText: 'All good.', stoppedBy: 'end', iterations: 1 });
  });

  it('runs the tools Claude asks for and gives the results back in the same session', async () => {
    const { claude, run } = await converse({ turns: [[{ text: 'Looking.', calls: [{ name: 'read_file', args: { q: 'a' } }] }, { text: 'Done.' }]] });
    expect((await run).finalText).toBe('Done.');
    expect(claude.answers()[0]!.result!.content).toEqual([{ type: 'text', text: 'read_file ran' }]);
    expect(claude.starts()).toHaveLength(1);
  });

  it('answers several calls in one message, which Claude Code makes one after another', async () => {
    const { claude, run } = await converse({ turns: [[{ calls: [{ name: 'read_file' }, { name: 'grep' }] }, { text: 'Done.' }]] });
    expect(await run).toMatchObject({ finalText: 'Done.', iterations: 2 });
    expect(claude.answers().map((a) => a.result!.content[0]!.text)).toEqual(['read_file ran', 'grep ran']);
  });

  it('says when a tool failed', async () => {
    const broken = tool('read_file', async () => { throw new Error('no such file'); });
    const { claude, run } = await converse({ turns: [[{ calls: [{ name: 'read_file' }] }, { text: 'Done.' }]] }, { tools: [broken] });
    await run;
    expect(claude.answers()[0]!.result).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Error: no such file' }] });
  });

  it('passes on a picture a tool returned', async () => {
    const see = tool('see', async () => [{ type: 'text', text: 'here' }, { type: 'image', mime: 'image/png', dataB64: 'AAAA' }]);
    const { claude, run } = await converse({ turns: [[{ calls: [{ name: 'see' }] }, { text: 'Done.' }]] }, { tools: [see] });
    await run;
    expect(claude.answers()[0]!.result!.content).toContainEqual({ type: 'image', data: 'AAAA', mimeType: 'image/png' });
  });

  it('puts the last-turn notice where Claude reads it, next to the tool result', async () => {
    const { claude, run } = await converse({ turns: [[{ calls: [{ name: 'grep' }] }, { text: 'Done.' }]] }, { maxIterations: 2 });
    await run;
    expect(JSON.stringify(claude.answers()[0]!.result!.content)).toContain('This is your last turn');
    expect(claude.said()).toHaveLength(1);
  });

  it('sends a follow-up to the same session', async () => {
    const { claude, run } = await converse({ turns: [[{ text: 'Short.' }], [{ text: 'Longer.' }]] }, { accept: (t) => (t === 'Short.' ? 'Say more.' : undefined) });
    expect((await run).finalText).toBe('Longer.');
    expect(claude.starts()).toHaveLength(1);
    expect(claude.said()[1]).toEqual([{ type: 'text', text: 'Say more.' }]);
  });

  it('counts the tokens of every request once', async () => {
    const { run } = await converse({ turns: [[{ calls: [{ name: 'grep' }] }, { text: 'Done.' }]] });
    expect((await run).usage).toEqual({ inputTokens: 4, outputTokens: 20, cacheReadTokens: 200, cacheWriteTokens: 10 });
  });

  it('says when an answer was cut off, so the loop asks for a shorter one', async () => {
    const { run } = await converse({ turns: [[{ text: 'half', stop: 'max_tokens' }], [{ text: 'whole' }]] });
    expect(await run).toMatchObject({ finalText: 'whole', iterations: 2 });
  });

  it('sends a picture with the task', async () => {
    const { claude, run } = await converse({ turns: [[{ text: 'A cat.' }]] }, { content: [{ type: 'text', text: 'What is it?' }, { type: 'image', mime: 'image/png', dataB64: 'AAAA' }] });
    await run;
    expect(claude.said()[0]).toEqual([
      { type: 'text', text: 'What is it?' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
    ]);
  });

  it('keeps conversations that run at the same time apart', async () => {
    const claude = standIn({ turns: [[{ calls: [{ name: 'whoami' }] }, { text: 'Done.' }]] });
    const client = new ClaudeCodeAdapter({ env: claude.env });
    const one = (name: string) =>
      runAgent({ client, system: 's', initialContent: [{ type: 'text', text: name }], tools: [tool('whoami', async () => [{ type: 'text', text: name }])], limits: { maxIterations: 4, maxOutputTokens: 1000 }, cwd: '/' });
    await Promise.all(['first', 'second', 'third'].map(one));
    expect(claude.answers().map((a) => a.result!.content[0]!.text).sort()).toEqual(['first', 'second', 'third']);
    expect(new Set(claude.starts().map((s) => s.pid)).size).toBe(3);
  });

  it('hands over to another provider part way, and starts afresh with the whole story when it comes back', async () => {
    const script: Script = { turns: [[{ calls: [{ name: 'grep' }] }, { exit: 1, stderr: 'boom' }]] };
    const next = new FakeLLMClient([{ text: 'Mine: reading.', toolCalls: [{ id: 'x', name: 'read_file', args: { q: 'b' } }], usage: { inputTokens: 1, outputTokens: 1 }, stopReason: 'tool_use' }]);
    const { claude, run } = await converse(script, { maxIterations: 3, wrap: (c) => new FallbackClient(c, [next]) });
    // The second session replays the same script, so it asks for grep again; that is as far as three turns go.
    await run;
    expect(claude.starts()).toHaveLength(2);
    const story = claude.said()[1]!.map((p) => p.text).join('\n');
    for (const part of ['Review this.', 'grep ran', 'Mine: reading.', 'read_file ran']) expect(story).toContain(part);
  });
});

describe('when Claude Code cannot answer', () => {
  it('says how to sign in when the token is refused, and does not try again', async () => {
    const { claude, run } = await converse({ turns: [[{ fail: { error: 'authentication_failed', status: 401, result: 'Failed to authenticate. API Error: 401 Invalid bearer token' } }]] });
    await expect(run).rejects.toThrow(/claude setup-token.*CLAUDE_CODE_OAUTH_TOKEN.*Invalid bearer token/s);
    expect(claude.starts()).toHaveLength(1);
  });

  it('passes on any other reason', async () => {
    const { run } = await converse({ turns: [[{ fail: { error: 'model_not_found', status: 404, result: "There's an issue with the selected model" } }]] });
    await expect(run).rejects.toThrow(/issue with the selected model/);
  });

  it('is an error when the model declined', async () => {
    const { run } = await converse({ turns: [[{ text: '', stop: 'refusal' }]] });
    await expect(run).rejects.toThrow(/declined/);
  });

  it('says what the program printed when it stops, without the token', async () => {
    const { run } = await converse({ turns: [], dieWith: "error: unknown option '--restricted' made-up-token-for-tests" });
    const err: unknown = await run.catch((e: unknown) => e);
    expect(String(err)).toMatch(/unknown option '--restricted'/);
    expect(String(err)).not.toContain('made-up-token-for-tests');
  });

  it('gives up on one that says nothing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { claude, run } = await converse({ turns: [[{ hang: true }]] }, { env: { FORGE_REQUEST_TIMEOUT_MS: '10000' } });
      let failure: unknown;
      run.catch((err: unknown) => { failure = err; });
      while (claude.said().length === 0) await new Promise((r) => setImmediate(r));
      while (!failure) {
        await vi.advanceTimersByTimeAsync(1000);
        await new Promise((r) => setImmediate(r));
      }
      expect(String(failure)).toMatch(/said nothing for 10 seconds/);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['a tool of its own', { tools: ['mcp__forge__grep', 'Bash'] }],
    ['a server that is not ours', { servers: [{ name: 'forge', status: 'connected' }, { name: 'claude-artifacts', status: 'connected' }] }],
    ['no tools at all', { tools: [] }],
  ])('refuses to go on with %s', async (_, wrong) => {
    const { claude, run } = await converse({ turns: [[{ text: 'Done.' }]], ...wrong });
    await expect(run).rejects.toThrow(/Claude Code started with/);
    await vi.waitFor(() => expect(isRunning(claude.starts()[0]!.pid)).toBe(false));
  });
});

describe('what Claude Code is given', () => {
  const started = async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'made-up-api-key-value');
    vi.stubEnv('GITHUB_TOKEN', 'made-up-github-value');
    try {
      const { claude, run } = await converse({ turns: [[{ text: 'Done.' }]] });
      await run;
      return claude;
    } finally {
      vi.unstubAllEnvs();
    }
  };

  it('is its own token and no other credential', async () => {
    const { env } = (await started()).starts()[0]!;
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('made-up-token-for-tests');
    for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GITHUB_TOKEN', 'FORGE_CLAUDE_BIN']) expect(env).not.toHaveProperty(name);
  });

  it('is an empty folder and empty settings, so nothing in the repository or the home folder configures it', async () => {
    const { cwd, cwdFiles, env, args } = (await started()).starts()[0]!;
    expect(cwdFiles).toEqual([]);
    expect(cwd).not.toBe(process.cwd());
    expect(env.CLAUDE_CONFIG_DIR).toBe(env.HOME);
    expect(env.HOME).not.toBe(process.env.HOME);
    expect(args).toEqual(expect.arrayContaining(['--restricted', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']));
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('mcp__forge__*');
  });

  it('is told what its tools are called', async () => {
    expect((await started()).starts()[0]!.system).toMatch(/^You review code\.[\s\S]*mcp__forge__/);
  });

  it('leaves nothing behind', async () => {
    const claude = await started();
    const { pid, env, cwd } = claude.starts()[0]!;
    await vi.waitFor(() => { expect(isRunning(pid)).toBe(false); expect(existsSync(env.HOME!)).toBe(false); expect(existsSync(cwd)).toBe(false); });
    await expect(fetch(claude.servers()[0]!.url)).rejects.toThrow();
  });
});

it('is a provider like any other', () => {
  const id: ProviderId = new ClaudeCodeAdapter({ env: standIn({ turns: [] }).env }).id;
  expect(id).toBe('claude-code');
});
