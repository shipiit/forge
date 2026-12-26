import type { ForgeConfig } from '../config.js';
import { stewardWanted } from './flows/steward.js';
import { handlePersonReview, handleStaleApproval, handleSteward, hasApproval } from './handlers.js';
import { isBot } from './identity.js';
import { isNamed } from './names.js';
import type { Work } from './plan.js';
import type { RepoBits } from './router.js';
import { stewardTasks } from './steward.js';

/** What follows a pull request after it is opened: its steward, and its approval. */

export function stewardWork(eventName: string, payload: any, config: ForgeConfig, bits: RepoBits, mentionHandle: string): Work[] {
  if (!config.steward) return [];
  const at = { owner: bits.owner, repo: bits.repo };
  return stewardTasks(eventName, payload, bits, { mentionHandle, branchPrefix: config.branchPrefix, auto: config.stewardAuto, reviewers: config.stewardReviewers }).map((task) => {
    const prNumber = task.kind === 'base' ? task.mergedPull : task.pullNumber;
    const args = { ...at, task, mentionHandle, auto: config.stewardAuto };
    return {
      ...at,
      name: `steward:${task.kind}`,
      flow: 'steward',
      writes: true,
      ...(task.kind === 'stop' ? { free: true } : {}),
      ...(prNumber ? { prNumber } : {}),
      wanted: (d) => stewardWanted(d, args),
      run: (d) => handleSteward(d, args),
    };
  });
}

/** Whether this account may start the steward's work and no other. */
export function isStewardsOnly(login: string | undefined, config: ForgeConfig): boolean {
  return isBot({ login }) && isNamed(login, config.stewardReviewers) && !isNamed(login, config.allowedBots);
}

/** Whether a person's review, or its dismissal, can change what the approval check says. */
function changesAnswer(payload: any): boolean {
  const review = payload?.review;
  if (isBot({ login: review?.user?.login })) return false;
  return payload.action === 'dismissed' || (payload.action === 'submitted' && ['approved', 'changes_requested'].includes(review?.state));
}

/**
 * Keeping the approval true to what happened since the review. Apart from it,
 * because not every push is reviewed, and a review can be skipped, capped or fail.
 */
export function approvalWork(eventName: string, payload: any, config: ForgeConfig, bits: RepoBits): Work[] {
  const pullNumber: unknown = payload?.pull_request?.number;
  if (typeof pullNumber !== 'number' || config.approvals.mode === 'off') return [];
  const at = { owner: bits.owner, repo: bits.repo, pullNumber };
  const work = { owner: at.owner, repo: at.repo, name: 'approval', flow: 'review' as const, writes: false, free: true, prNumber: pullNumber };
  if (eventName === 'pull_request_review') return changesAnswer(payload) ? [{ ...work, run: (d) => handlePersonReview(d, at) }] : [];
  const moved = payload?.action === 'synchronize' || (payload?.action === 'edited' && payload?.changes?.base);
  if (config.approvals.mode !== 'approve' || eventName !== 'pull_request' || !moved) return [];
  return [{ ...work, wanted: (d) => hasApproval(d, at), run: (d) => handleStaleApproval(d, at) }];
}
