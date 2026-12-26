import { parseSteward, renderSteward, STEWARD_LABEL, STEWARD_MARKER, type StewardState } from '../steward.js';
import { isOwnBranch, type PullAt } from './branchWork.js';
import { findOwn } from './comments.js';
import { DISPLAY, type HandlerDeps } from './deps.js';

const DEFAULT_MAX_PUSHES = 10;

/** One pull request's steward, as Forge's own comment on it remembers it. */
export interface Steward {
  commentId: number;
  state: StewardState;
}

export const maxPushes = (deps: HandlerDeps): number => deps.stewardMaxPushes ?? DEFAULT_MAX_PUSHES;

/** The comment, on or off. Undefined when there is none, or when Forge cannot tell which comments are its own. */
export async function readSteward(deps: HandlerDeps, at: PullAt): Promise<Steward | undefined> {
  const own = await findOwn(deps.octokit, { owner: at.owner, repo: at.repo, issueNumber: at.pullNumber }, STEWARD_MARKER);
  const state = parseSteward(own?.body);
  return own?.id !== undefined && state ? { commentId: own.id, state } : undefined;
}

export type Pull = Awaited<ReturnType<HandlerDeps['octokit']['rest']['pulls']['get']>>['data'];

/** The pull request, or undefined when it is closed or its branch is somebody else's. */
export async function openPull(deps: HandlerDeps, at: PullAt): Promise<Pull | undefined> {
  const pr = (await deps.octokit.rest.pulls.get({ owner: at.owner, repo: at.repo, pull_number: at.pullNumber })).data;
  if (pr.state === 'closed' || !isOwnBranch(at, pr.head.repo?.full_name)) return undefined;
  return pr;
}

export async function addLabel(deps: HandlerDeps, at: PullAt): Promise<void> {
  await deps.octokit.rest.issues
    .addLabels?.({ owner: at.owner, repo: at.repo, issue_number: at.pullNumber, labels: [STEWARD_LABEL] })
    .catch(() => deps.log('steward: could not add the label'));
}

/** Whether the pull request is still open, and somebody still wants Forge to look after it. */
export async function stewardWants(deps: HandlerDeps, at: PullAt): Promise<boolean> {
  const [steward, pr] = await Promise.all([readSteward(deps, at), deps.octokit.rest.pulls.get({ owner: at.owner, repo: at.repo, pull_number: at.pullNumber })]);
  return (steward?.state.on ?? false) && pr.data.state !== 'closed';
}

/** Save a new state, in the existing comment if there is one. */
export async function writeSteward(deps: HandlerDeps, at: PullAt, state: StewardState, commentId?: number): Promise<void> {
  const body = renderSteward(state, maxPushes(deps), DISPLAY);
  const where = { owner: at.owner, repo: at.repo };
  if (commentId === undefined) await deps.octokit.rest.issues.createComment({ ...where, issue_number: at.pullNumber, body });
  else await deps.octokit.rest.issues.updateComment({ ...where, comment_id: commentId, body });
}

/**
 * Note what was done. Reads the state again first: somebody may have said stop
 * while the work was running, and this must not switch it back on.
 */
export async function noteSteward(deps: HandlerDeps, at: PullAt, line: string, pushed: boolean): Promise<void> {
  const now = await readSteward(deps, at);
  if (!now) return;
  const pushes = now.state.pushes + (pushed ? 1 : 0);
  const spent = now.state.on && pushes >= maxPushes(deps);
  const log = [...now.state.log, line, ...(spent ? [`That was the last of ${maxPushes(deps)} commits it may push. Over to you.`] : [])];
  await writeSteward(deps, at, { on: now.state.on && !spent, pushes, log }, now.commentId);
}
