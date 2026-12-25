import { afterEach, describe, it, expect, vi } from 'vitest';
import { BedrockAdapter } from '../../src/providers/bedrock.js';

afterEach(() => vi.unstubAllEnvs());
const client = { send: async () => ({}) };

describe('the model Bedrock uses', () => {
  it('is an open-weights one unless another is named', () => {
    vi.stubEnv('BEDROCK_MODEL_ID', '');
    const b = new BedrockAdapter({ client });
    expect(b.model).toBe('openai.gpt-oss-120b-1:0');
    expect(b.supportsVision, 'it reads text only').toBe(false);
  });

  it('is the one configured', () => {
    vi.stubEnv('BEDROCK_MODEL_ID', 'google.gemma-3-27b-it');
    expect(new BedrockAdapter({ client }).model).toBe('google.gemma-3-27b-it');
    expect(new BedrockAdapter({ client }).supportsVision).toBe(true);
    expect(new BedrockAdapter({ client, model: 'x' }).model).toBe('x');
  });
});
