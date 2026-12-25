import { describe, it, expect } from 'vitest';
import { runAgent } from '../../src/agent/loop.js';
import type { Tool } from '../../src/agent/tools/types.js';
import { AnthropicAdapter, mapAnthropicStop, thinkingFor } from '../../src/providers/anthropic.js';
import { toBedrockMessages } from '../../src/providers/bedrock.js';
import { toGeminiContents } from '../../src/providers/gemini.js';
import { toOpenAIMessages } from '../../src/providers/openai.js';
import type { Msg } from '../../src/providers/types.js';

const usage = { input_tokens: 1, output_tokens: 1 };
const list: Tool = { spec: { name: 'list_dir', description: '', parameters: { type: 'object', properties: {} } }, run: async () => [{ type: 'text', text: 'ok' }] };

/** The bodies sent for a scripted Anthropic conversation, run through the real loop. */
async function converse(responses: Array<{ content: unknown[]; stop_reason: string }>, thinkingBudget = 2048) {
  const sent: Array<{ messages: Msg[]; thinking?: unknown }> = [];
  const client = new AnthropicAdapter({
    model: 'claude-opus-5-6',
    thinkingBudget,
    promptCaching: false,
    client: { messages: { create: async (b) => { sent.push(structuredClone(b) as never); return { ...responses[sent.length - 1]!, usage } as never; } } },
  });
  const result = await runAgent({ client, system: 's', initialContent: [{ type: 'text', text: 'go' }], tools: [list], limits: { maxIterations: 5, maxOutputTokens: 100 }, cwd: '/' });
  return { sent, result };
}

describe('which kind of thinking a model takes', () => {
  it.each(['claude-opus-4-6', 'claude-opus-4-8', 'claude-sonnet-4-6', 'claude-opus-5', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2'])(
    'is adaptive for %s, which refuses or is retiring a fixed budget',
    (model) => expect(thinkingFor(model, 2048)).toEqual({ type: 'adaptive' }),
  );
  it.each(['claude-opus-4-5', 'claude-haiku-4-5-20251001', 'claude-sonnet-4-20250514', 'claude-3-7-sonnet-20250219'])('is a budget for %s', (model) =>
    expect(thinkingFor(model, 2048)).toEqual({ type: 'enabled', budget_tokens: 2048 }),
  );
  it('is nothing when it is off', () => expect(thinkingFor('claude-opus-5-6', 0)).toBeUndefined());
});

describe('thinking next to a tool call', () => {
  const content = [
    { type: 'thinking', thinking: 'hm', signature: 'sig1' },
    { type: 'redacted_thinking', data: 'xx' },
    { type: 'text', text: 'Looking.' },
    { type: 'thinking', thinking: 'more', signature: 'sig2' },
    { type: 'tool_use', id: 't', name: 'list_dir', input: {} },
  ];

  it('goes back exactly as it came', async () => {
    const { sent, result } = await converse([{ content, stop_reason: 'tool_use' }, { content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' }]);
    expect(sent[1]!.messages[1]).toEqual({ role: 'assistant', content });
    expect(result.finalText).toBe('done');
  });

  it('goes back when the model thinks without being asked to', async () => {
    const { sent } = await converse([{ content, stop_reason: 'tool_use' }, { content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' }], 0);
    expect(sent[0]!.thinking).toBeUndefined();
    expect(sent[1]!.messages[1]!.content).toEqual(content);
  });

  it('is dropped with the call when the reply was cut off part way', async () => {
    const { sent } = await converse([
      { content: [{ type: 'thinking', thinking: 'hm' }, { type: 'tool_use', id: 't', name: 'list_dir', input: {} }], stop_reason: 'max_tokens' },
      { content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' },
    ]);
    const second = JSON.stringify(sent[1]!.messages);
    expect(second).not.toContain('tool_use');
    expect(second).not.toContain('thinking');
    expect(second).toMatch(/not run/);
  });

  it('is not shown to another provider', () => {
    const messages: Msg[] = [
      { role: 'assistant', content: [{ type: 'verbatim', provider: 'anthropic', content }, { type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't', name: 'list_dir', args: {} }] },
    ];
    for (const out of [toOpenAIMessages('s', messages), toGeminiContents(messages), toBedrockMessages(messages)]) {
      expect(JSON.stringify(out)).not.toMatch(/sig1|verbatim|null/);
      expect(JSON.stringify(out)).toContain('Looking.');
    }
  });
});

it('treats a full context window as a cut-off answer', () => {
  expect(mapAnthropicStop('model_context_window_exceeded')).toBe('max_tokens');
});
