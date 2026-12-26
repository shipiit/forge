import type { Recorder } from '../usage/index.js';
import { NO_CAP } from '../util/budget.js';
import { DISPLAY, type HandlerDeps } from './flows/deps.js';

interface At {
  owner: string;
  repo: string;
  issueNumber?: number;
  prNumber?: number;
}

/** Events in which somebody asked for this, and is waiting for an answer. */
export const ASKED = /^(?:issue_comment|pull_request_review_comment|issues|check_run)\b/;

/**
 * Whether the month's budget is spent, for this repository or the whole server.
 *
 * Checked before a run starts. One already running finishes, so a month can end
 * over the cap by what was in flight; the cap for a single run bounds that.
 */
export async function heldByMonthlyCap(deps: HandlerDeps, at: At, recorder: Recorder, trigger: string): Promise<boolean> {
  const own = deps.spendCapPerMonthUsd ?? NO_CAP;
  const server = deps.serverCapPerMonthUsd ?? NO_CAP;
  if (own === NO_CAP && server === NO_CAP) return false;
  if (!recorder.spentSince) {
    deps.log('a monthly spend cap is set, but nothing records what is spent. Set FORGE_USAGE=1 for it to work.');
    return false;
  }
  const now = new Date((deps.now ?? Date.now)());
  const since = Date.UTC(now.getUTCFullYear(), now.getUTCMonth());
  const isSpent = recorder.spentSince(since, { owner: at.owner, repo: at.repo }) >= own || recorder.spentSince(since) >= server;
  if (!isSpent) return false;

  deps.log(`monthly spend cap reached; not starting on ${at.owner}/${at.repo}`);
  const on = at.issueNumber ?? at.prNumber;
  if (on && ASKED.test(trigger)) {
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
    const body = `⏸️ **${DISPLAY}** has reached its monthly spend cap, so it did not start. It works again on ${next}, or when a maintainer raises the cap. Security scans still run.`;
    await deps.octokit.rest.issues.createComment({ owner: at.owner, repo: at.repo, issue_number: on, body }).catch(() => deps.log('could not say so in a comment'));
  }
  return true;
}
