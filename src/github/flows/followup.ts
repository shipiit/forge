import { stripHidden } from '../context.js';
import { listReviewComments, threadOf } from '../reviewComments.js';
import { inTurn, withLock } from './agentRun.js';
import { branchKey, changeBranch, describeThread, isOwnBranch, pullContext, type PullAt } from './branchWork.js';
import { DISPLAY, type HandlerDeps } from './deps.js';
import { withWorkingComment } from './live.js';
import type { PullRequest } from './review.js';

export interface FollowupArgs extends PullAt {
  question: string;
  /** The first comment of the review thread it was asked in, if it was one. */
  commentId?: number;
}

/**
 * Respond to an @mention on a PR by actually changing code: clone the PR head
 * branch, let the agent edit + verify, then push a follow-up commit to that same
 * branch and comment a summary. Falls back to a read-only reply if no change was
 * produced. This is what lets reviewers say "@forge fix this" and get a commit.
 */
export function handlePrFollowup(deps: HandlerDeps, args: FollowupArgs): Promise<void> {
  // The same request twice is a redelivery. Two different ones both get an answer.
  const key = `followup:${args.owner}/${args.repo}#${args.pullNumber}:${args.commentId ?? ''}:${args.question}`;
  return withLock(key, deps.log, () => inTurn(branchKey(args), () => doPrFollowup(deps, args)));
}

/** Answer in a review thread. False when GitHub refuses, so the caller can say it somewhere else. */
export async function replyInThread(deps: HandlerDeps, at: PullAt, commentId: number, body: string): Promise<boolean> {
  try {
    await deps.octokit.request('POST /repos/{owner}/{repo}/pulls/{pull_number}/comments/{comment_id}/replies', {
      owner: at.owner,
      repo: at.repo,
      pull_number: at.pullNumber,
      comment_id: commentId,
      body,
    });
    return true;
  } catch (err) {
    deps.log(`could not reply in the thread (${err instanceof Error ? err.message : 'unknown'}); commenting instead`);
    return false;
  }
}

/** Answer where the question was asked: in its review thread, or on the pull request. */
async function answer(deps: HandlerDeps, args: FollowupArgs, body: string): Promise<void> {
  if (args.commentId && (await replyInThread(deps, args, args.commentId, body))) return;
  await deps.octokit.rest.issues.createComment({ owner: args.owner, repo: args.repo, issue_number: args.pullNumber, body });
}

async function doPrFollowup(deps: HandlerDeps, args: FollowupArgs): Promise<void> {
  const { octokit, log } = deps;
  const pr = (await octokit.rest.pulls.get({ owner: args.owner, repo: args.repo, pull_number: args.pullNumber })).data;
  const headRepo = pr.head.repo?.full_name;
  if (!isOwnBranch(args, headRepo)) {
    log(`followup: #${args.pullNumber} comes from ${headRepo ?? 'a deleted fork'}; not pushing`);
    await answer(
      deps,
      args,
      `${DISPLAY} can't push to this pull request: its branch is in ${headRepo ? `\`${headRepo}\`` : 'a fork that no longer exists'}, ` +
        `not in this repository. Comment \`/review\` for a review with suggested changes you can apply.`,
    );
    return;
  }

  if (args.commentId || !deps.liveProgress) return changeAndAnswer(deps, args, pr, (body) => answer(deps, args, body));
  const opening = `👀 **${DISPLAY}** is working on this.`;
  await withWorkingComment(deps, { ...args, issueNumber: args.pullNumber }, opening, (d, finish) => changeAndAnswer(d, args, pr, finish));
}

async function changeAndAnswer(deps: HandlerDeps, args: FollowupArgs, pr: PullRequest, say: (body: string) => Promise<void>): Promise<void> {
  const thread = args.commentId ? threadOf(await listReviewComments(deps.octokit, args, deps.log), args.commentId) : [];
  const where = thread.length ? `The request was made in a review thread, so "this" means what the thread is about.\n\n${describeThread(thread)}` : '';
  const done = await changeBranch(deps, {
    at: args,
    branch: pr.head.ref,
    mcp: true,
    context: [await pullContext(deps, args, pr), where].filter(Boolean).join('\n\n'),
    request: () => `The request:\n\n${stripHidden(args.question)}\n\nIf code changes are needed, make them and verify with tests.`,
    message: (r) => `forge: ${args.question}`.slice(0, 200) + `\n\n${r.finalText}`.slice(0, 3000),
  });
  if (!done) return;
  const { finalText } = done.result;
  await say(
    done.pushed
      ? `🔧 ${DISPLAY} pushed a follow-up commit to \`${pr.head.ref}\`.\n\n${done.warning}${finalText}\n\n${done.verified}`
      : done.warning + (finalText || `${DISPLAY} reviewed the request but made no code change.`),
  );
}
