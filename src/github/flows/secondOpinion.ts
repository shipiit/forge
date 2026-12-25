import type { AgentResult } from '../../agent/loop.js';
import type { LLMClient } from '../../providers/types.js';
import type { HandlerDeps } from './deps.js';

/** Who checked the findings, for the line under a report. */
export interface CheckedBy {
  /** The other model, when it did the checking. */
  model?: string;
  /** One was chosen, and could not be used. */
  missing?: boolean;
}

/** Run the verifier with the model chosen for it, and with the run's own when that one is not available. */
export async function withSecondOpinion(
  deps: HandlerDeps,
  verify: (client: LLMClient) => Promise<AgentResult>,
): Promise<{ result: AgentResult; by: CheckedBy }> {
  const { client, problem } = deps.verifier ?? {};
  if (!client) {
    if (problem) deps.log(`second verifier: ${problem}`);
    return { result: await verify(deps.client), by: problem ? { missing: true } : {} };
  }
  try {
    return { result: await verify(client), by: { model: `\`${client.model}\` (${client.id})` } };
  } catch (err) {
    deps.log(`second verifier failed (${err instanceof Error ? err.message : 'unknown'}); using ${deps.client.model}`);
    return { result: await verify(deps.client), by: { missing: true } };
  }
}

/** One sentence for the report, or nothing when nobody asked for a second model. */
export function renderCheckedBy(by: CheckedBy | undefined): string {
  if (by?.model) return ` Verified by ${by.model}.`;
  return by?.missing ? ' ⚠️ The second verifier could not be used, so the model that found these also checked them.' : '';
}
