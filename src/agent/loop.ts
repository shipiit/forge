import type { ContentPart, Msg, Usage } from '../providers/types.js';
import type { AgentResult, RunAgentOptions } from './loopTypes.js';
import { runTools } from './runTools.js';
import type { ToolContext } from './tools/types.js';
import { indexTools } from './tools/registry.js';
import { withRetry } from '../util/resilience.js';
import { addUsage, estimateCost } from '../util/cost.js';
import { NO_CAP, budgetState, wouldExceed } from '../util/budget.js';
import { compactMessages } from './compaction.js';

export type { AgentEvent, AgentLimits, AgentResult, RunAgentOptions, StoppedBy } from './loopTypes.js';

/**
 * Default output-token budget for a single model turn, shared by every flow.
 * Override per-deployment with FORGE_MAX_OUTPUT_TOKENS (e.g. lower it for models
 * whose hard cap is smaller, like Claude 3.5 Sonnet on Bedrock at 8192).
 */
export function maxOutputTokens(env: NodeJS.ProcessEnv = process.env): number {
  const set = Number(env.FORGE_MAX_OUTPUT_TOKENS);
  return Number.isInteger(set) && set > 0 ? set : 16_384;
}

/** Times an answer that hit the output limit is asked for again before giving up on it. */
const MAX_REWRITES = 2;

const LAST_TURN =
  'This is your last turn: no more tools will run. Write your final answer now, in the format you were asked for, ' +
  'from what you have established so far. Do not present anything you did not check as checked.';

const CUT_OFF =
  'Your answer was cut off at the output limit, so none of it can be used. Write the complete answer again and make it ' +
  'shorter: keep every important point and drop detail.';

const CALL_CUT_OFF = 'Your reply was cut off at the output limit, so the tool call in it was not run. Make it again in smaller pieces.';

/**
 * Drive the model/tool loop until the model finishes or limits are hit.
 *
 * Each turn: call the model; if it requests tools, run them, feed the results
 * back, and continue. The assistant's tool_use turn and the resulting
 * tool_result turn are both recorded so providers can round-trip correctly.
 */
export async function runAgent(opts: RunAgentOptions): Promise<AgentResult> {
  const conversation = new AbortController();
  const result = await drive(opts, conversation.signal).finally(() => conversation.abort());
  // Read afterwards: a client that fell back to another provider answers with that one's name.
  return { ...result, model: opts.client.model };
}

async function drive(opts: RunAgentOptions, signal: AbortSignal): Promise<AgentResult> {
  const { client, system, initialContent, tools, limits, cwd, security, onEvent, actionTools, accept } = opts;
  const byName = indexTools(tools);
  const toolSpecs = tools.map((t) => t.spec);
  const ctx: ToolContext = { cwd, supportsVision: client.supportsVision, ...(security ? { security } : {}) };

  let messages: Msg[] = [{ role: 'user', content: initialContent }];
  let usage: Usage = { inputTokens: 0, outputTokens: 0 };
  let finalText = '';
  const capUsd = limits.maxSpendUsd ?? NO_CAP;
  let nudged = false; // ensure the model actually writes a final answer if it ends empty
  let actedNudged = false;
  let complained = false;
  let rewrites = 0;
  let warned = false; // it was told to conclude, so its answer is what it had, not all there was
  const acted = new Set<string>();

  const startedAt = Date.now();
  for (let n = 1; n <= limits.maxIterations; n++) {
    // Between turns, never mid-turn: stopping the run is a decision, killing a
    // request in flight throws away work already paid for.
    if (limits.maxWallClockMs && Date.now() - startedAt >= limits.maxWallClockMs) {
      onEvent?.({ type: 'deadline', elapsedMs: Date.now() - startedAt, iterations: n - 1 });
      return { finalText, iterations: n - 1, stoppedBy: 'deadline', messages, usage };
    }
    onEvent?.({ type: 'iteration', n });

    // Elide stale tool output once the transcript is genuinely large. Rewriting
    // history costs the cached prefix, so this only fires when resending the
    // full transcript would cost more than rebuilding the cache.
    const compaction = compactMessages(messages);
    if (compaction.compacted) {
      messages = compaction.messages;
      onEvent?.({ type: 'compacted', savedChars: compaction.savedChars });
    }

    const turnStartedAt = Date.now();
    const res = await withRetry(() => client.chat({ system, messages, tools: toolSpecs, maxTokens: limits.maxOutputTokens, signal }));
    onEvent?.({
      type: 'turn',
      idx: n,
      startedAt: turnStartedAt,
      latencyMs: Date.now() - turnStartedAt,
      usage: res.usage,
      stopReason: res.stopReason,
      ...(res.reasoning ? { reasoningChars: res.reasoning.length } : {}),
    });
    const turnUsd = estimateCost(res.usage, client.model).usd;
    usage = addUsage(usage, res.usage);

    // Spend cap. Checked after the turn that was already paid for, and again
    // projected forward, so the run stops *before* an overspend rather than
    // discovering it afterwards.
    const budget = budgetState(usage, client.model, capUsd);
    if (budget.exceeded || wouldExceed(budget, turnUsd)) {
      onEvent?.({ type: 'budget', spentUsd: budget.spentUsd, capUsd: budget.capUsd });
      if (res.text) finalText = res.text;
      return { finalText, iterations: n, stoppedBy: 'budget', messages, usage, budget };
    }

    // Record the assistant turn (text + any tool_use calls).
    // A reply cut off part way is kept as text only: its thinking has no
    // signature, and its last tool call may be missing its end.
    const cutOff = res.stopReason === 'max_tokens';
    const assistantParts: ContentPart[] = [];
    if (res.verbatim && !cutOff) assistantParts.push(res.verbatim);
    if (res.text) assistantParts.push({ type: 'text', text: res.text });
    for (const call of cutOff ? [] : res.toolCalls) {
      assistantParts.push({ type: 'tool_use', id: call.id, name: call.name, args: call.args });
    }
    if (assistantParts.length > 0) messages.push({ role: 'assistant', content: assistantParts });
    if (res.text) {
      finalText = res.text;
      onEvent?.({ type: 'assistant_text', text: res.text });
    }

    if (cutOff) {
      if (res.toolCalls.length > 0) {
        messages.push({ role: 'user', content: [{ type: 'text', text: CALL_CUT_OFF }] });
        continue;
      }
      if (rewrites >= MAX_REWRITES) return { finalText, iterations: n, stoppedBy: 'truncated', messages, usage };
      rewrites++;
      messages.push({ role: 'user', content: [{ type: 'text', text: CUT_OFF }] });
      continue;
    }

    if (res.toolCalls.length === 0 || res.stopReason === 'end') {
      // Self-correct: the model tried to finish but produced no text. Nudge it once
      // to actually write the answer instead of returning an empty result.
      if (!finalText.trim() && !nudged) {
        nudged = true;
        messages.push({
          role: 'user',
          content: [{ type: 'text', text: 'You have not written your final answer yet. Write it now, in full, as instructed.' }],
        });
        continue;
      }

      // A model that ends by describing its next step has not finished, it has
      // stopped: "I'll search for where run_tests is consumed" is an intention,
      // and the loop was reading it as an answer because it came with no tool
      // call attached. On a flow whose job is to change something, say so once.
      const didWork = actionTools?.some((t) => acted.has(t)) ?? true;
      if (!didWork && !actedNudged) {
        actedNudged = true;
        messages.push({
          role: 'user',
          content: [
            {
              type: 'text',
              text:
                'You have not changed anything yet — you described what you would do rather than doing it. ' +
                'Carry out the next step now using the tools. If, having looked, no change is needed, say so ' +
                'plainly and give the reason; do not restate a plan.',
            },
          ],
        });
        continue;
      }
      const complaint = complained ? undefined : accept?.(finalText);
      if (complaint && n < limits.maxIterations) {
        complained = true;
        messages.push({ role: 'user', content: [{ type: 'text', text: complaint }] });
        continue;
      }
      return { finalText, iterations: n, stoppedBy: warned ? 'limit' : 'end', messages, usage };
    }

    const results = await runTools({ calls: res.toolCalls, byName, ctx, turnIdx: n, onEvent, onSuccess: (name) => acted.add(name) });
    if (n === limits.maxIterations - 1) {
      warned = true;
      results.push({ type: 'text', text: LAST_TURN });
    }
    messages.push({ role: 'user', content: results });
  }

  return { finalText, iterations: limits.maxIterations, stoppedBy: 'limit', messages, usage };
}
