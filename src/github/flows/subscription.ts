import { REVIEW_ALWAYS_LABEL, REVIEW_OFF_LABEL } from '../router.js';
import { DISPLAY, type HandlerDeps } from './deps.js';

/**
 * Whether pushes to one pull request start reviews.
 *
 * Forge is stateless, so the choice lives on the pull request itself as a label:
 * durable, visible to the team, and free.
 */

interface Pull {
  owner: string;
  repo: string;
  pullNumber: number;
}

/** Swap one label for the other. False when the new one could not be added. */
async function swap(deps: HandlerDeps, at: Pull, add: string, remove: string): Promise<boolean> {
  const { issues } = deps.octokit.rest;
  const on = { owner: at.owner, repo: at.repo, issue_number: at.pullNumber };
  try {
    if (!issues.addLabels) throw new Error('labels are not available');
    await issues.addLabels({ ...on, labels: [add] });
  } catch (err) {
    deps.log(`could not add ${add} to #${at.pullNumber}: ${err instanceof Error ? err.message : 'unknown'}`);
    return false;
  }
  // GitHub answers 404 when it was not there, which is what is wanted.
  await issues.removeLabel?.({ ...on, name: remove }).catch(() => deps.log(`#${at.pullNumber} had no ${remove} label to remove`));
  return true;
}

/** `review always`: every push to this pull request is reviewed. */
export async function subscribe(deps: HandlerDeps, at: Pull): Promise<void> {
  if (await swap(deps, at, REVIEW_ALWAYS_LABEL, REVIEW_OFF_LABEL)) deps.log(`subscribed #${at.pullNumber} to push-triggered reviews`);
}

/** `review stop`: no push starts a review here, whatever the repository's settings say. */
export async function handleReviewStop(deps: HandlerDeps, at: Pull): Promise<void> {
  const stopped = await swap(deps, at, REVIEW_OFF_LABEL, REVIEW_ALWAYS_LABEL);
  const body = stopped
    ? `🔕 **${DISPLAY}** — pushes no longer start a review here. Comment \`/review\` for one, or \`/review always\` to start them again.`
    : `**${DISPLAY}** could not add the \`${REVIEW_OFF_LABEL}\` label, so pushes still start reviews. Add it by hand, or give Forge permission to write to issues.`;
  await deps.octokit.rest.issues.createComment({ owner: at.owner, repo: at.repo, issue_number: at.pullNumber, body });
}
