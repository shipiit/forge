import { createSingleClient } from '../providers/index.js';
import type { ProviderId } from '../providers/types.js';
import { redactSecrets } from '../util/resilience.js';

export interface TryResult {
  ok: boolean;
  /** The model that answered, or why none did. */
  detail: string;
}

/** One short question to the model, which is the only check that proves a key, a model and a network all work. */
export async function tryProvider(provider: ProviderId, env: NodeJS.ProcessEnv = process.env): Promise<TryResult> {
  try {
    const client = createSingleClient({ provider }, {}, env);
    await client.chat({ system: 'Answer in one word.', messages: [{ role: 'user', content: [{ type: 'text', text: 'Say: ready' }] }], tools: [], maxTokens: 1000 });
    return { ok: true, detail: client.model };
  } catch (err) {
    return { ok: false, detail: redactSecrets(err instanceof Error ? err.message : 'It did not answer.', env) };
  }
}
