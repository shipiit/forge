import { describe, it, expect } from 'vitest';
import { secondVerifier } from '../../src/providers/verifier.js';

describe('the second verifier', () => {
  it('is nobody unless one is chosen', () => {
    expect(secondVerifier({}, {})).toBeUndefined();
  });

  it('is the provider and model that were chosen, with nothing behind them that could stand in', () => {
    const v = secondVerifier({ provider: 'openai', model: 'gpt-4.1' }, { OPENAI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k', FORGE_FALLBACK_PROVIDERS: 'anthropic' });
    expect(v?.problem).toBeUndefined();
    expect(v?.client).toMatchObject({ id: 'openai', model: 'gpt-4.1' });
  });

  it.each<[string, { provider?: string; model?: string }, NodeJS.ProcessEnv, RegExp]>([
    ['without its credentials', { provider: 'openai' }, {}, /OPENAI_API_KEY/],
    ['nobody has heard of', { provider: 'acme' }, {}, /Unknown provider: acme/],
    ['named only by a model', { model: 'gpt-4.1' }, {}, /verify_provider/],
    ['that is Claude on Bedrock', { provider: 'bedrock', model: 'us.anthropic.claude-x' }, { AWS_REGION: 'us-east-1' }, /Bedrock/],
    ['that is Claude on Bedrock by way of the environment', { provider: 'bedrock' }, { AWS_REGION: 'us-east-1', BEDROCK_MODEL_ID: 'anthropic.claude-x' }, /Bedrock/],
  ])('is not one %s, and says why', (_what, choice, env, why) => {
    const v = secondVerifier(choice, env);
    expect(v?.client).toBeUndefined();
    expect(v?.problem).toMatch(why);
  });
});
