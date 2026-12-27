import { maxOutputTokens, type AgentLimits, type AgentResult } from '../../agent/loop.js';
import { NO_CAP } from '../../util/budget.js';
import { estimateCost } from '../../util/cost.js';
import { MemoryRateLimitStore, checkRateLimit, renderRateLimited, repoKey } from '../../util/rateLimit.js';
import type { HandlerDeps } from './deps.js';

/** Process-local window, shared by every handler in this process. */
const defaultRateLimitStore = new MemoryRateLimitStore();

/**
 * Wall-clock ceiling for one run.
 *
 * Fifteen minutes: several times the slowest healthy review measured, and well
 * under the point where somebody has stopped waiting and gone to look at
 * something else. A check that takes longer than that has stopped being a check
 * and become a thing people merge around.
 */
function deadlineMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.FORGE_RUN_DEADLINE_MS);
  if (!Number.isFinite(raw) || raw <= 0) return 900_000;
  return Math.min(Math.max(raw, 60_000), 6 * 3_600_000);
}

const DEFAULT_TURNS = 25;

/** Agent turns this run is allowed. */
export function turnsFor(deps: HandlerDeps): number {
  return deps.maxIterations ?? DEFAULT_TURNS;
}

/** The limits every runAgent call in a handler should carry. */
export function limitsFor(deps: HandlerDeps, maxIterations = turnsFor(deps), maxSpendUsd = deps.spendCapPerRunUsd ?? NO_CAP): AgentLimits {
  return {
    maxIterations,
    maxOutputTokens: maxOutputTokens(),
    maxSpendUsd,
    maxWallClockMs: deadlineMs(),
  };
}

/** USD left of this run's cap, after what its agents have spent. */
export function leftToSpend(deps: HandlerDeps, results: readonly AgentResult[]): number {
  const spent = results.reduce((sum, r) => sum + estimateCost(r.usage, r.model ?? deps.client.model).usd, 0);
  return (deps.spendCapPerRunUsd ?? NO_CAP) - spent;
}

/**
 * Ask whether this repository may start another run, and consume capacity if so.
 *
 * Posts one comment when it declines, so a maintainer sees why nothing happened
 * rather than assuming the agent is broken. Returns true when the run may go on.
 */
export async function allowRun(
  deps: HandlerDeps,
  owner: string,
  repo: string,
  issueNumber?: number,
): Promise<boolean> {
  const limit = deps.maxRunsPerHour ?? 0;
  if (!limit || limit <= 0) return true;

  const now = (deps.now ?? Date.now)();
  const decision = await checkRateLimit(
    deps.rateLimitStore ?? defaultRateLimitStore,
    repoKey(owner, repo),
    limit,
    now,
  );
  if (decision.allowed) return true;

  deps.log(`rate limit reached for ${owner}/${repo}: ${decision.used}/${decision.limit} in the last hour`);
  deps.run?.skip('rate limited');
  if (issueNumber) {
    try {
      await deps.octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number: issueNumber,
        body: renderRateLimited(decision, now),
      });
    } catch {
      /* the limit still applies even if we could not say so */
    }
  }
  return false;
}
