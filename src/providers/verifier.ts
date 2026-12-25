import { checkProvider, createSingleClient, SUPPORTED_PROVIDERS } from './index.js';
import type { LLMClient, ProviderId } from './types.js';

/**
 * Another model to check findings with, chosen by `verify_provider`.
 *
 * A model that made a mistake tends to agree with it when asked again. One
 * from somebody else has different blind spots.
 */
export interface SecondVerifier {
  client?: LLMClient;
  /** Why the one that was chosen cannot be used. For the log, not for a comment. */
  problem?: string;
}

const isProvider = (name: string): name is ProviderId => SUPPORTED_PROVIDERS.some((p) => p === name);

/** Undefined when none was chosen. */
export function secondVerifier(choice: { provider?: string; model?: string }, env: NodeJS.ProcessEnv = process.env): SecondVerifier | undefined {
  const { provider, model } = choice;
  if (!provider) return model ? { problem: 'verify_model needs verify_provider to say whose model it is' } : undefined;
  if (!isProvider(provider)) return { problem: `Unknown provider: ${provider}. Supported: ${SUPPORTED_PROVIDERS.join(', ')}` };
  const check = checkProvider(provider, env);
  if (!check.ok) return { problem: check.problems.join(' ') };
  if (provider === 'bedrock' && /claude|anthropic/i.test(model ?? env.BEDROCK_MODEL_ID ?? '')) {
    return { problem: 'Claude is not used through Bedrock; choose the anthropic provider, or another Bedrock model' };
  }
  try {
    // No fallback chain: it would quietly answer with the model this is meant to check.
    return { client: createSingleClient({ provider, ...(model ? { model } : {}) }, {}, env) };
  } catch (err) {
    return { problem: err instanceof Error ? err.message : 'it could not be set up' };
  }
}
