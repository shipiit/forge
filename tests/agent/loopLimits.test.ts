import { describe, it, expect } from 'vitest';
import { runAgent, type RunAgentOptions } from '../../src/agent/loop.js';
import type { Tool } from '../../src/agent/tools/types.js';
import type { ChatRequest, ChatResult, LLMClient } from '../../src/providers/types.js';
import { look, say, usage } from '../helpers/pullRequest.js';

function setup(chat: (n: number) => ChatResult) {
  const requests: ChatRequest[] = [];
  const ran: unknown[] = [];
  const client: LLMClient = {
    id: 'fake', model: 'fake', supportsVision: false,
    async chat(req) {
      requests.push(structuredClone(req));
      return chat(requests.length);
    },
  };
  const write: Tool = {
    spec: { name: 'list_dir', description: '', parameters: { type: 'object', properties: {} } },
    async run(args) {
      ran.push(args);
      return [{ type: 'text', text: 'ok' }];
    },
  };
  const go = (over: Partial<RunAgentOptions> = {}) =>
    runAgent({ client, system: 's', initialContent: [{ type: 'text', text: 'go' }], tools: [write], limits: { maxIterations: 6, maxOutputTokens: 100 }, cwd: '/', ...over });
  return { go, requests, ran };
}
const lastText = (r: ChatRequest) => JSON.stringify(r.messages.at(-1));

describe('an answer cut off at the output limit', () => {
  it('is asked for again, and the complete one is used', async () => {
    const t = setup((n) => (n === 1 ? say('half an ans', 'max_tokens') : say('whole answer')));
    const r = await t.go();
    expect(r).toMatchObject({ stoppedBy: 'end', finalText: 'whole answer' });
    expect(lastText(t.requests[1]!)).toMatch(/cut off/);
  });

  it('is reported as truncated when it keeps happening', async () => {
    const t = setup(() => say('half', 'max_tokens'));
    const r = await t.go();
    expect(r.stoppedBy).toBe('truncated');
    expect(t.requests).toHaveLength(3);
  });

  it('never runs a tool call that may be missing its end', async () => {
    const t = setup((n) => (n === 1 ? { ...look(), stopReason: 'max_tokens' } : say('done')));
    await t.go();
    expect(t.ran).toEqual([]);
    expect(lastText(t.requests[1]!)).toMatch(/not run/);
  });
});

describe('running out of turns', () => {
  it('tells the model on its last turn, so it writes up what it has', async () => {
    const t = setup((n) => (n < 6 ? look() : say('what I found')));
    const r = await t.go();
    expect(lastText(t.requests[5]!)).toMatch(/last turn/i);
    expect(lastText(t.requests[4]!)).not.toMatch(/last turn/i);
    expect(r).toMatchObject({ stoppedBy: 'limit', finalText: 'what I found' });
  });

  it('is not claimed when the model finished on its own in the last turn allowed', async () => {
    const t = setup(() => say('done'));
    expect(await t.go({ limits: { maxIterations: 1, maxOutputTokens: 100 } })).toMatchObject({ stoppedBy: 'end' });
  });
});

describe('checking the final answer', () => {
  const accept = (text: string) => (text === 'good' ? undefined : 'Reply with the word good.');

  it('sends it back once with the complaint', async () => {
    const t = setup((n) => say(n === 1 ? 'bad' : 'good'));
    expect(await t.go({ accept })).toMatchObject({ finalText: 'good' });
    expect(lastText(t.requests[1]!)).toContain('Reply with the word good.');
  });

  it('takes what it gets the second time', async () => {
    const t = setup(() => say('bad'));
    expect(await t.go({ accept })).toMatchObject({ finalText: 'bad', stoppedBy: 'end' });
    expect(t.requests).toHaveLength(2);
  });
});

it('counts usage for every turn it asked for', async () => {
  const t = setup((n) => (n === 1 ? say('x', 'max_tokens') : say('y')));
  expect((await t.go()).usage.inputTokens).toBe(usage.inputTokens * 2);
});
