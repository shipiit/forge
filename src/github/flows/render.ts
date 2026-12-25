import type { AgentResult } from '../../agent/loop.js';
import type { Usage } from '../../providers/types.js';
import { renderBudgetStop } from '../../util/budget.js';
import { addUsage, estimateCost, formatCost } from '../../util/cost.js';

/**
 * The token/spend line under a comment.
 *
 * Off by default on a public repository is the wrong call — but so is printing
 * what a team spends under every comment on one. `show_cost` in agent.yml, or
 * FORGE_SHOW_COST=0, hides it; the run is still recorded either way, so the
 * number is not lost, only unpublished.
 */
export function costFooter(usage: Usage, model: string, show = false): string {
  if (!show) return '';
  const c = estimateCost(usage, model);
  if (c.inputTokens === 0 && c.outputTokens === 0) return '';
  return `\n\n<sub>🧮 ${formatCost(c)} · model \`${model}\`</sub>`;
}

/** The same line for a run several models worked on, each at its own price. */
export function costOfAll(results: readonly AgentResult[], model: string, show = false): string {
  const models = [...new Set(results.map((r) => r.model ?? model))];
  const usage = results.reduce<Usage>((sum, r) => addUsage(sum, r.usage), { inputTokens: 0, outputTokens: 0 });
  if (models.length < 2) return costFooter(usage, models[0] ?? model, show);
  if (!show) return '';
  const each = results.map((r) => estimateCost(r.usage, r.model ?? model));
  const total = {
    ...estimateCost(usage, model),
    usd: each.reduce((n, c) => n + c.usd, 0),
    usdWithoutCache: each.reduce((n, c) => n + c.usdWithoutCache, 0),
    priced: each.every((c) => c.priced),
  };
  return `\n\n<sub>🧮 ${formatCost(total)} · models ${models.map((m) => `\`${m}\``).join(', ')}</sub>`;
}

/**
 * Prefix a result with the spend-cap notice when the run stopped early.
 *
 * Without this, a truncated run reads as a confident, complete answer — which is
 * the worst possible failure mode for something that writes code reviews.
 */
export function withBudgetNotice(result: AgentResult, model: string, body: string): string {
  if (result.stoppedBy !== 'budget' || !result.budget) return body;
  return `${renderBudgetStop(result.budget, result.model ?? model)}\n\n---\n\n${body}`;
}

/** Collapse repeated lines and cap length so a rambling model summary stays readable. */
export function cleanSummary(text: string, maxChars = 1200): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of (text || '').split('\n')) {
    const line = raw.trimEnd();
    const key = line.trim();
    if (key && seen.has(key)) continue; // drop duplicate non-empty lines (model repetition)
    if (key) seen.add(key);
    out.push(line);
  }
  let s = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (s.length > maxChars) s = s.slice(0, maxChars).trimEnd() + ' …';
  return s || '_(no summary produced)_';
}
