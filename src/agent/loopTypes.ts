import type { ContentPart, LLMClient, Msg, Usage } from '../providers/types.js';
import type { BudgetState } from '../util/budget.js';
import type { SecurityScannerLike, Tool } from './tools/types.js';

export interface AgentLimits {
  maxIterations: number;
  maxOutputTokens: number;
  /**
   * USD ceiling for this run. Omit or pass Infinity for no cap.
   *
   * maxIterations bounds turns, which is not the same as bounding cost — the
   * same turn count is a very different bill on a large repository or an
   * expensive model.
   */
  maxSpendUsd?: number;
  /**
   * Wall-clock ceiling for the whole run, in milliseconds.
   *
   * Turn count and spend both bound the run in the dimensions a healthy
   * provider varies in. Neither bounds time: a stalling endpoint answers every
   * turn eventually, cheaply and within the iteration count, and still costs
   * twenty minutes. Measured — two turns at 491s and 711s inside a twelve-turn
   * review that should have taken two minutes.
   *
   * Checked between turns, so it stops the run rather than interrupting one.
   * Whatever has been found by then is reported: a partial review posted is
   * worth more than a complete one nobody waited for.
   */
  maxWallClockMs?: number;
}

/**
 * Why a run ended.
 *
 * `end` the model finished; `limit` it used every turn; `budget` it reached the
 * spend cap; `deadline` it ran out of time; `truncated` its answer kept
 * exceeding the output limit.
 */
export type StoppedBy = 'end' | 'limit' | 'budget' | 'deadline' | 'truncated';

export interface AgentResult {
  finalText: string;
  iterations: number;
  /** Anything but `end` means it stopped early, and `finalText` may not be a whole answer. */
  stoppedBy: StoppedBy;
  messages: Msg[];
  usage: Usage;
  /** The model that answered, which is what `usage` is priced by. */
  model?: string;
  /** Set when stoppedBy is 'budget'; what it had spent when it stopped. */
  budget?: BudgetState;
}

export interface RunAgentOptions {
  client: LLMClient;
  system: string;
  /** Initial user content (task text, issue body, extracted images, diff, …). */
  initialContent: ContentPart[];
  tools: Tool[];
  limits: AgentLimits;
  cwd: string;
  /** Optional per-run security scanner; every write is checked against it. */
  security?: SecurityScannerLike;
  /** Optional callback for progress logging (tool calls, iterations). */
  onEvent?: (event: AgentEvent) => void;
  /**
   * Names of tools that count as having done the work.
   *
   * On a flow that is supposed to change something, a run that ends having
   * called none of them has not finished — it has stopped. Set this and the
   * loop nudges once before accepting that ending.
   */
  actionTools?: string[];
  /**
   * Checks the final answer. Return what is wrong with it to have the model
   * write it again; it is asked once.
   */
  accept?: (finalText: string) => string | undefined;
}

export type AgentEvent =
  | { type: 'iteration'; n: number }
  | { type: 'tool'; name: string; args: Record<string, unknown> }
  | {
      type: 'tool_done';
      name: string;
      turnIdx: number;
      /** The call's arguments, for the record. Redacted before storage. */
      args: Record<string, unknown>;
      durationMs: number;
      ok: boolean;
      error?: string;
      outputBytes: number;
    }
  | { type: 'turn'; idx: number; startedAt: number; latencyMs: number; usage: Usage; stopReason: string; reasoningChars?: number }
  | { type: 'tool_error'; name: string; message: string }
  | { type: 'assistant_text'; text: string }
  | { type: 'compacted'; savedChars: number }
  | { type: 'budget'; spentUsd: number; capUsd: number }
  | { type: 'deadline'; elapsedMs: number; iterations: number };
