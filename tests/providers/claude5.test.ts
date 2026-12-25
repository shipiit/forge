import { describe, it, expect } from 'vitest';
import { compactMessages } from '../../src/agent/compaction.js';
import { AnthropicAdapter, toAnthropicMessages, type AnthropicOptions } from '../../src/providers/anthropic.js';
import { FakeLLMClient } from '../../src/providers/fake.js';
import { FallbackClient } from '../../src/providers/fallback.js';
import { clampMaxTokens } from '../../src/providers/limits.js';
import type { ChatRequest, Msg, ProviderId } from '../../src/providers/types.js';
import { withRetry } from '../../src/util/resilience.js';

const usage = { input_tokens: 10, output_tokens: 5 };
const answer = { content: [{ type: 'text' as const, text: 'ok' }], stop_reason: 'end_turn', usage };
const req: ChatRequest = { system: 's', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], tools: [], maxTokens: 16_384 };

type Reply = Awaited<ReturnType<NonNullable<AnthropicOptions['client']>['messages']['create']>>;

/** An adapter whose requests are recorded, and that always gets `reply` back. */
function recording(opts: AnthropicOptions = {}, reply: Reply = answer) {
  const sent: Array<{ body: Record<string, unknown>; headers?: Record<string, string> }> = [];
  const adapter = new AnthropicAdapter({
    ...opts,
    client: { messages: { create: async (body, options) => { sent.push({ body, ...(options?.headers ? { headers: options.headers } : {}) }); return reply; } } },
  });
  return { adapter, sent };
}

describe('trimming a long conversation', () => {
  const turn = (id: string, provider: ProviderId): Msg[] => [
    {
      role: 'assistant',
      content: [
        { type: 'verbatim', provider, content: [{ type: 'thinking', thinking: '', signature: `sig-${id}` }, { type: 'tool_use', id, name: 'read_file', input: {} }] },
        { type: 'tool_use', id, name: 'read_file', args: {} },
      ],
    },
    { role: 'user', content: [{ type: 'tool_result', toolCallId: id, content: 'x'.repeat(20_000) }] },
  ];
  const long = (provider: ProviderId): Msg[] => [
    { role: 'user', content: [{ type: 'text', text: 'task' }] },
    ...Array.from({ length: 10 }, (_, i) => turn(`t${i}`, provider)).flat(),
  ];

  it('sends back no signed thinking, which the API ties to the untrimmed conversation', () => {
    const { messages, compacted } = compactMessages(long('anthropic'));
    expect(compacted).toBe(true);
    const wire = JSON.stringify(toAnthropicMessages(messages));
    expect(wire).not.toContain('sig-');
    expect(wire.match(/"tool_use"/g)).toHaveLength(10);
  });

  it('keeps signed thinking while nothing was trimmed', () => {
    const { messages, compacted } = compactMessages(long('anthropic').slice(0, 5));
    expect(compacted).toBe(false);
    expect(JSON.stringify(toAnthropicMessages(messages))).toContain('sig-t0');
  });

  it("leaves another provider's own turns alone", () => {
    const { messages } = compactMessages(long('gemini'));
    expect(JSON.stringify(messages).match(/sig-/g)).toHaveLength(10);
  });
});

describe('how much a model may write', () => {
  it.each([
    ['claude-opus-5-6', 128_000],
    ['claude-fable-5-2', 128_000],
    ['claude-haiku-5-5', 128_000],
    ['claude-sonnet-4-6', 128_000],
    ['claude-haiku-4-5', 64_000],
    ['claude-3-5-haiku-20241022', 8192],
    ['some-unknown-model', 16_384],
  ])('%s stops at %i', (model, cap) => expect(clampMaxTokens(model, 1_000_000)).toBe(cap));

  it('leaves room to think on a model that always does, so the answer is not cut short', async () => {
    const { adapter, sent } = recording({ model: 'claude-opus-5-6' });
    await adapter.chat(req);
    expect(sent[0]!.body.max_tokens).toBe(32_768);
  });

  it('asks for exactly the budget on a model that only thinks when told to', async () => {
    const { adapter, sent } = recording({ model: 'claude-opus-4-8' });
    await adapter.chat(req);
    expect(sent[0]!.body.max_tokens).toBe(16_384);
  });
});

describe('how hard the model works', () => {
  it('is left to the model when nothing is set', async () => {
    const { adapter, sent } = recording({ model: 'claude-opus-5-6' });
    await adapter.chat(req);
    expect(sent[0]!.body).not.toHaveProperty('output_config');
  });

  it('is what was asked for', async () => {
    const { adapter, sent } = recording({ model: 'claude-opus-5-6', effort: 'high' });
    await adapter.chat(req);
    expect(sent[0]!.body.output_config).toEqual({ effort: 'high' });
  });

  it('is not sent to a model that has no such setting', async () => {
    const { adapter, sent } = recording({ model: 'claude-haiku-4-5', effort: 'high' });
    await adapter.chat(req);
    expect(sent[0]!.body).not.toHaveProperty('output_config');
  });

  it('refuses a level that does not exist, at the start and not on the first call', () => {
    expect(() => new AnthropicAdapter({ model: 'claude-opus-5-6', effort: 'extreme' })).toThrow(/FORGE_EFFORT.*low, medium, high, xhigh, max/);
  });
});

describe('a request the model declines', () => {
  const refused: Reply = { content: [], stop_reason: 'refusal', stop_details: { category: 'cyber', explanation: 'declined' }, usage };

  it('is an error that says why, not an empty answer', async () => {
    const { adapter } = recording({ model: 'claude-opus-5-6' }, refused);
    await expect(adapter.chat(req)).rejects.toThrow(/claude-opus-5-6 declined.*cyber/);
  });

  it('is not tried again on the same model', async () => {
    const { adapter, sent } = recording({ model: 'claude-opus-5-6' }, refused);
    await expect(withRetry(() => adapter.chat(req), { sleep: async () => {} })).rejects.toThrow(/declined/);
    expect(sent).toHaveLength(1);
  });

  it('goes to the next provider in the chain', async () => {
    const { adapter } = recording({ model: 'claude-opus-5-6' }, refused);
    const next = new FakeLLMClient([{ text: 'from the next one', toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 }, stopReason: 'end' }]);
    expect((await new FallbackClient(adapter, [next]).chat(req)).text).toBe('from the next one');
  });
});

describe("Anthropic's own fallback for a declined request", () => {
  it.each(['claude-opus-5-6', 'claude-opus-5', 'claude-fable-5-2', 'claude-sonnet-5-5'])('is asked for on %s', async (model) => {
    const { adapter, sent } = recording({ model });
    await adapter.chat(req);
    expect(sent[0]!.body.fallbacks).toBe('default');
    expect(sent[0]!.headers).toEqual({ 'anthropic-beta': 'server-side-fallback-2026-07-01' });
  });

  it.each(['claude-haiku-5-5', 'claude-sonnet-5', 'claude-opus-4-8'])('is not sent to %s, which does not take it', async (model) => {
    const { adapter, sent } = recording({ model });
    await adapter.chat(req);
    expect(sent[0]!.body).not.toHaveProperty('fallbacks');
    expect(sent[0]!.headers).toBeUndefined();
  });

  it('can be turned off', async () => {
    const { adapter, sent } = recording({ model: 'claude-opus-5-6', refusalFallback: false });
    await adapter.chat(req);
    expect(sent[0]!.body).not.toHaveProperty('fallbacks');
  });

  const handedOver: Reply = {
    content: [{ type: 'fallback', from: { model: 'claude-opus-5-6' }, to: { model: 'claude-opus-4-8' } }, { type: 'text', text: 'ok' }],
    stop_reason: 'end_turn',
    usage: {
      input_tokens: 412,
      output_tokens: 264,
      iterations: [
        { type: 'message', input_tokens: 535, output_tokens: 20, cache_read_input_tokens: 7, cache_creation_input_tokens: 3 },
        { type: 'fallback_message', input_tokens: 412, output_tokens: 264, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      ],
    },
  };

  it('keeps the marker between the two models for the next turn', async () => {
    const { adapter } = recording({ model: 'claude-opus-5-6' }, handedOver);
    expect((await adapter.chat(req)).verbatim?.content).toEqual(handedOver.content);
  });

  it('counts what the declined attempt used as well', async () => {
    const { adapter } = recording({ model: 'claude-opus-5-6' }, handedOver);
    expect((await adapter.chat(req)).usage).toEqual({ inputTokens: 947, outputTokens: 284, cacheReadTokens: 7, cacheWriteTokens: 3 });
  });
});

it('uses the newest Opus when no model was named', () => {
  const before = process.env.ANTHROPIC_MODEL;
  delete process.env.ANTHROPIC_MODEL;
  try {
    expect(recording().adapter.model).toBe('claude-opus-5-6');
  } finally {
    if (before !== undefined) process.env.ANTHROPIC_MODEL = before;
  }
});
