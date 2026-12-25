import { stripHidden } from '../context.js';
import { commitMerge, mergeBase, stillConflicted, type Merge } from '../merge.js';
import { listReviewComments, threadOf, type ReviewComment } from '../reviewComments.js';
import { STEWARD_LABEL, type StewardTask } from '../steward.js';
import { inTurn } from './agentRun.js';
import { branchKey, changeBranch, describeThread, isOwnBranch, pullContext, type PullAt } from './branchWork.js';
import { handleCiFailure } from './ci.js';
import { DISPLAY, type HandlerDeps } from './deps.js';
import { replyInThread } from './followup.js';
import { noteSteward, readSteward, stewardWants, writeSteward } from './stewardState.js';
import { askForReplies, readReplies } from './stewardReplies.js';

export interface StewardArgs {
  owner: string;
  repo: string;
  task: StewardTask;
  /** How people address Forge, e.g. "@shipit-forge". */
  mentionHandle: string;
}

type Pull = Awaited<ReturnType<HandlerDeps['octokit']['rest']['pulls']['get']>>['data'];

/** GitHub works out whether a pull request merges in the background, and says null until it has. */
const MERGEABLE_TRIES = 5;
const MERGEABLE_WAIT_MS = 3000;

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export async function handleSteward(deps: HandlerDeps, args: StewardArgs): Promise<void> {
  const { task } = args;
  const at = (pullNumber: number): PullAt => ({ owner: args.owner, repo: args.repo, pullNumber });
  switch (task.kind) {
    case 'start':
      return start(deps, at(task.pullNumber), task.by);
    case 'stop':
      return stop(deps, at(task.pullNumber), task.by);
    case 'ci':
      if (!(await isStewarded(deps, at(task.pullNumber)))) return;
      return handleCiFailure(deps, { ...at(task.pullNumber), headBranch: task.headBranch, headSha: task.headSha });
    case 'review':
      return inTurn(branchKey(at(task.pullNumber)), () => answerReview(deps, at(task.pullNumber), task, args.mentionHandle.toLowerCase()));
    case 'base':
      return baseMoved(deps, args, task.branch);
  }
}

/** Whether an event is worth starting a run for. Most are about pull requests nobody asked Forge to look after. */
export async function stewardWanted(deps: HandlerDeps, args: StewardArgs): Promise<boolean> {
  const { task } = args;
  if (task.kind === 'start' || task.kind === 'stop') return true;
  if (task.kind === 'base') return (await stewardedOn(deps, args, task.branch)).length > 0;
  return isStewarded(deps, { owner: args.owner, repo: args.repo, pullNumber: task.pullNumber });
}

async function isStewarded(deps: HandlerDeps, at: PullAt): Promise<boolean> {
  const on = (await readSteward(deps, at))?.state.on ?? false;
  if (!on) deps.log(`steward: not looking after #${at.pullNumber}`);
  return on;
}

/** The pull request, or undefined when it is closed or its branch is somebody else's. */
async function openPull(deps: HandlerDeps, at: PullAt): Promise<Pull | undefined> {
  const pr = (await deps.octokit.rest.pulls.get({ owner: at.owner, repo: at.repo, pull_number: at.pullNumber })).data;
  if (pr.state === 'closed' || !isOwnBranch(at, pr.head.repo?.full_name)) return undefined;
  return pr;
}

async function start(deps: HandlerDeps, at: PullAt, by: string): Promise<void> {
  const issue = { owner: at.owner, repo: at.repo, issue_number: at.pullNumber };
  const pr = await openPull(deps, at);
  if (!pr) {
    const body = `${DISPLAY} can't look after this pull request: it is closed, or its branch is in a fork that ${DISPLAY} cannot push to.`;
    await deps.octokit.rest.issues.createComment({ ...issue, body });
    return;
  }
  const before = await readSteward(deps, at);
  // Asking again is a decision to go on, so the count starts over.
  await writeSteward(deps, at, { on: true, pushes: 0, log: [...(before?.state.log ?? []), `Started by @${by}.`] }, before?.commentId);
  await deps.octokit.rest.issues.addLabels?.({ ...issue, labels: [STEWARD_LABEL] }).catch(() => deps.log('steward: could not add the label'));

  // What is already wrong will not send another event.
  await resolveConflicts(deps, at);
  const now = await openPull(deps, at);
  if (now) await handleCiFailure(deps, { ...at, headBranch: now.head.ref, headSha: now.head.sha });
}

async function stop(deps: HandlerDeps, at: PullAt, by: string): Promise<void> {
  const before = await readSteward(deps, at);
  if (!before?.state.on) {
    await deps.octokit.rest.issues.createComment({ owner: at.owner, repo: at.repo, issue_number: at.pullNumber, body: `${DISPLAY} is not looking after this pull request.` });
    return;
  }
  await writeSteward(deps, at, { ...before.state, on: false, log: [...before.state.log, `Stopped by @${by}.`] }, before.commentId);
}

/** A person's review: change what it asks for, and answer each comment where it was made. */
async function answerReview(deps: HandlerDeps, at: PullAt, task: Extract<StewardTask, { kind: 'review' }>, handle: string): Promise<void> {
  if (!(await isStewarded(deps, at))) return;
  const pr = await openPull(deps, at);
  if (!pr) return;
  const all = await listReviewComments(deps.octokit, at, deps.log);
  // A comment that names Forge has a run of its own.
  const asked = all.filter((c) => c.reviewId === task.reviewId && !c.body.toLowerCase().includes(handle));
  const summary = task.body.toLowerCase().includes(handle) ? '' : stripHidden(task.body).trim();
  // "LGTM" is not a request, and answering it would cost a run.
  if (asked.length === 0 && (!summary || task.approves)) {
    deps.log(`steward: the review on #${at.pullNumber} asks for nothing`);
    return;
  }

  const root = (c: ReviewComment): number => c.replyTo ?? c.id;
  // Anybody may write in a thread of a public repository. Only this review's comments are a request.
  const others = [...new Set(asked.map(root))].map((id) => describeThread(threadOf(all, id).filter((c) => !asked.includes(c)))).filter(Boolean);
  const done = await changeBranch(deps, {
    at,
    branch: pr.head.ref,
    context: [await pullContext(deps, at, pr), others.length ? `What else was said in the same threads:\n\n${others.join('\n\n')}` : ''].filter(Boolean).join('\n\n'),
    request: () =>
      [
        `@${task.reviewer} reviewed this pull request. For each comment: make the change if it asks for one, answer it if it is a question, and if you ` +
          `think it is wrong, change nothing and say why, pointing at the code. Run the tests after changing anything.`,
        summary ? `The review as a whole says:\n${summary}` : '',
        ...asked.map((c) => `## Comment ${c.id}\n\n${describeThread([c])}`),
        askForReplies(asked.map((c) => c.id)),
      ]
        .filter(Boolean)
        .join('\n\n'),
    accept: (text) => (readReplies(text) ? undefined : askForReplies(asked.map((c) => c.id))),
    stillWanted: () => stewardWants(deps, at),
    message: (r) => `forge: address @${task.reviewer}'s review\n\n${readReplies(r.finalText)?.summary ?? ''}`.slice(0, 3000).trim(),
  });
  if (!done) return;

  const replies = readReplies(done.result.finalText);
  const unsaid: string[] = [];
  for (const c of asked) {
    const reply = replies?.byComment.get(c.id);
    if (reply && !(await replyInThread(deps, at, root(c), reply))) unsaid.push(reply);
  }
  const outcome = done.pushed ? `🔧 ${DISPLAY} pushed a commit for @${task.reviewer}'s review. ${done.verified}` : '';
  const body = [done.warning.trim(), replies ? replies.summary : done.result.finalText, ...unsaid, outcome].filter(Boolean).join('\n\n');
  if (body) await deps.octokit.rest.issues.createComment({ owner: at.owner, repo: at.repo, issue_number: at.pullNumber, body });
  await noteSteward(deps, at, done.pushed ? `Pushed a commit for @${task.reviewer}'s review.` : `Answered @${task.reviewer}'s review.`, done.pushed);
}

/** The open pull requests into a branch that Forge looks after. */
async function stewardedOn(deps: HandlerDeps, args: StewardArgs, branch: string): Promise<PullAt[]> {
  const { data } = await deps.octokit.rest.pulls.list({ owner: args.owner, repo: args.repo, state: 'open', base: branch, per_page: 100 });
  // The label only narrows the list. Whether there is a steward is read from Forge's comment.
  const labelled = data.filter((p) => p.labels?.some((l) => l.name === STEWARD_LABEL)).map((p) => ({ owner: args.owner, repo: args.repo, pullNumber: p.number }));
  const on = await Promise.all(labelled.map((at) => isStewarded(deps, at)));
  return labelled.filter((_, i) => on[i]);
}

/** The base branch has new commits. Which of the pull requests into it conflict now? */
async function baseMoved(deps: HandlerDeps, args: StewardArgs, branch: string): Promise<void> {
  const errors: unknown[] = [];
  for (const at of await stewardedOn(deps, args, branch)) {
    // One that cannot be merged says nothing about the next.
    await resolveConflicts(deps, at).catch((err: unknown) => errors.push(err));
  }
  if (errors.length) throw errors[0];
}

async function conflicts(deps: HandlerDeps, at: PullAt): Promise<Pull | undefined> {
  for (let i = 0; i < MERGEABLE_TRIES; i++) {
    const pr = await openPull(deps, at);
    if (!pr || pr.mergeable === true) return undefined;
    if (pr.mergeable === false) return pr;
    if (i < MERGEABLE_TRIES - 1) await (deps.sleep ?? wait)(MERGEABLE_WAIT_MS);
  }
  deps.log(`steward: GitHub did not say whether #${at.pullNumber} can merge`);
  return undefined;
}

function resolveConflicts(deps: HandlerDeps, at: PullAt): Promise<void> {
  return inTurn(branchKey(at), async () => {
    const pr = await conflicts(deps, at);
    if (!pr) return;
    const base = pr.base.ref;
    let merge: Merge = { upToDate: true, conflicts: [], unmarked: new Map() };
    let left: string[] = [];
    const done = await changeBranch(deps, {
      at,
      branch: pr.head.ref,
      context: await pullContext(deps, at, pr),
      prepare: async (ws) => {
        merge = await mergeBase(ws, base);
        return merge.upToDate ? undefined : merge.conflicts.map((f) => `- ${f}`).join('\n');
      },
      request: (list) =>
        list
          ? `\`${base}\` was merged into this branch and git left conflicts in these files:\n${list}\n\nResolve every one. Keep what both sides meant to do: ` +
            `read the code around each conflict, and \`git log\`, before choosing. Remove every conflict marker, then run the tests. Change nothing that the ` +
            `conflicts do not require. Finish with one sentence per file on how you resolved it.` +
            (merge.unmarked.size
              ? `\n\nGit wrote no markers in ${[...merge.unmarked.keys()].join(', ')}, because one side deleted the file or it is not text. Delete it or edit it, ` +
                `whichever keeps what both sides meant. If you leave it as it is, it counts as not resolved and goes to a person.`
              : '')
          : `\`${base}\` was merged into this branch without conflicts. Run the tests, and fix only what the merge broke.`,
      stillWanted: () => stewardWants(deps, at),
      message: () => `Merge ${base} into ${pr.head.ref}`,
      commit: async (ws, message) => {
        left = await stillConflicted(ws, merge);
        if (left.length) return false;
        await commitMerge(ws, message);
        return true;
      },
    });
    if (!done) return;
    const list = merge.conflicts.map((f) => `\`${f}\``).join(', ');
    const body = done.pushed
      ? `🔀 ${DISPLAY} merged \`${base}\` into this branch${list ? ` and resolved conflicts in ${list}` : ''}.\n\n${done.warning}${done.result.finalText}\n\n${done.verified}`
      : `🔀 This branch conflicts with \`${base}\`, and ${DISPLAY} could not resolve ${left.map((f) => `\`${f}\``).join(', ')}. Nothing was pushed.\n\n${done.warning}${done.result.finalText}`;
    await deps.octokit.rest.issues.createComment({ owner: at.owner, repo: at.repo, issue_number: at.pullNumber, body });
    await noteSteward(deps, at, done.pushed ? `Merged \`${base}\` and resolved the conflicts.` : `Could not resolve the conflicts with \`${base}\`.`, done.pushed);
  });
}
