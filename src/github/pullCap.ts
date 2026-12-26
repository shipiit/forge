import type { Recorder } from '../usage/index.js';
import { NO_CAP } from '../util/budget.js';
import type { PullAt } from './flows/branchWork.js';
import { findOwnOrThrow } from './flows/comments.js';
import { DISPLAY, type HandlerDeps } from './flows/deps.js';
import { ASKED } from './monthlyCap.js';

const MARKER = '<!-- forge-pull-cap -->';

/**
 * USD that may still be spent on one pull request.
 *
 * Checked before a run starts, and handed to it as its own cap, so one run can
 * go over only by the call it was in. Work running at the same time is not seen.
 */
export function leftForPull(deps: HandlerDeps, at: PullAt, recorder: Recorder): number {
  const cap = deps.spendCapPerPullUsd ?? NO_CAP;
  if (cap === NO_CAP) return NO_CAP;
  if (!recorder.spentSince) {
    deps.log('a spend cap per pull request is set, but nothing records what is spent. Set FORGE_USAGE=1 for it to work.');
    return NO_CAP;
  }
  return Math.max(0, cap - recorder.spentSince(0, { owner: at.owner, repo: at.repo, pullNumber: at.pullNumber }));
}

/** Say that the cap is reached: to whoever asked, or once when nobody did. */
export async function sayPullCapReached(deps: HandlerDeps, at: PullAt, trigger: string): Promise<void> {
  deps.log(`spend cap reached for ${at.owner}/${at.repo}#${at.pullNumber}; not starting`);
  try {
    if (!ASKED.test(trigger) && (await findOwnOrThrow(deps.octokit, { owner: at.owner, repo: at.repo, issueNumber: at.pullNumber }, MARKER))) return;
    const body =
      `⏸️ **${DISPLAY}** has reached the spend cap for this pull request, so it did not start. ` +
      `A maintainer can raise \`spend_cap_per_pull_usd\` in \`.github/agent.yml\`. Security scans still run.\n\n${MARKER}`;
    await deps.octokit.rest.issues.createComment({ owner: at.owner, repo: at.repo, issue_number: at.pullNumber, body });
  } catch (err) {
    deps.log(`could not say so in a comment (${err instanceof Error ? err.message : 'unknown'})`);
  }
}
