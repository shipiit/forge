import { describe, it, expect } from 'vitest';
import { listModels, renderModels, type ModelSource } from '../src/models.js';

const env = { ANTHROPIC_API_KEY: 'made-up', OPENAI_API_KEY: 'made-up' };
async function* pages<T>(...items: T[]) { yield* items; }

const live: ModelSource = {
  anthropic: async () => ({
    data: [
      { id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', max_input_tokens: 1_000_000, max_tokens: 128_000 },
      { id: 'claude-next-9', display_name: 'Claude Next 9' },
    ],
  }),
  openai: () => pages({ id: 'gpt-4o' }, { id: 'text-embedding-3-small' }),
  gemini: () => pages({ name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', inputTokenLimit: 1_048_576, outputTokenLimit: 65_536, supportedActions: ['generateContent'] }, { name: 'models/embedding-001', supportedActions: ['embedContent'] }),
};

describe('listing models', () => {
  it("asks the provider, so a model newer than Forge is there too", async () => {
    const list = await listModels('anthropic', env, live);
    expect(list).toMatchObject({ live: true, models: [{ id: 'claude-opus-5-6', name: 'Claude Opus 5.6', context: 1_000_000, output: 128_000, isDefault: true }, { id: 'claude-next-9' }] });
    expect(list.models[0]!.price).toEqual({ in: 4, out: 20 });
    expect(list.models[1]!.price).toBeUndefined();
  });

  it('leaves out models that do not chat', async () => {
    expect((await listModels('openai', env, live)).models.map((m) => m.id)).toEqual(['gpt-4o']);
    expect((await listModels('gemini', { GEMINI_API_KEY: 'x' }, live)).models.map((m) => m.id)).toEqual(['gemini-2.5-pro']);
  });

  it('never calls the API with a Claude Code token: that list is built in', async () => {
    const list = await listModels('claude-code', { CLAUDE_CODE_OAUTH_TOKEN: 'made-up' }, { ...live, anthropic: async () => { throw new Error('called'); } });
    expect(list.live).toBe(false);
    expect(list.models.map((m) => m.id)).toEqual(['claude-fable-5-2', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5']);
  });

  it('offers only the open models on Bedrock', async () => {
    const list = await listModels('bedrock', { AWS_REGION: 'us-east-1' }, live);
    expect(list.models.length).toBeGreaterThan(0);
    expect(list.models.every((m) => /^(google\.gemma|openai\.gpt-oss)-/.test(m.id))).toBe(true);
  });

  it('says what is missing for a provider that is not set up', async () => {
    expect((await listModels('openai', {}, live)).problem).toMatch(/OPENAI_API_KEY/);
  });

  it('says why a provider did not answer, without its key', async () => {
    const list = await listModels('anthropic', { ANTHROPIC_API_KEY: 'made-up-key-in-an-error' }, { ...live, anthropic: async () => { throw new Error('401 bad key made-up-key-in-an-error'); } });
    expect(list.problem).toMatch(/401 bad key/);
    expect(list.problem).not.toContain('made-up-key');
  });
});

describe('showing them', () => {
  it('has the id to copy, the size, the price and the default', async () => {
    const text = renderModels([await listModels('anthropic', env, live)]);
    expect(text).toMatch(/claude-opus-5-6\s+Claude Opus 5\.6\s+1M in, 128K out\s+\$4 \/ \$20\s+default/);
    expect(text).toMatch(/claude-next-9/);
  });

  it('says when a list is built in and when there is nothing', async () => {
    expect(renderModels([await listModels('claude-code', { CLAUDE_CODE_OAUTH_TOKEN: 'x', PATH: '' }, live)])).toMatch(/built in/);
    expect(renderModels([{ provider: 'openai', live: true, models: [] }])).toMatch(/none/i);
  });
});
