import { runAgent, type AgentResult } from '../../agent/loop.js';
import { mentionSystemPrompt } from '../../agent/prompts.js';
import { buildRepoMap } from '../../agent/repomap.js';
import { editToolset } from '../../agent/tools/registry.js';
import type { ContentPart } from '../../providers/types.js';
import { stripHidden, UNTRUSTED_NOTE } from '../context.js';
import { loadRepoInstructions, renderProjectContextBlock } from '../conventions.js';
import { fetchPrDiff } from '../pr.js';
import type { ReviewComment } from '../reviewComments.js';
import { stoppedEarly } from '../verify.js';
import { realWorkspace, type Workspace } from '../workspace.js';
import { watch, progress, pick, prompt } from './agentRun.js';
import { installDependencies, runProjectTests } from './checks.js';
import { peopleSaid } from './comments.js';
import type { HandlerDeps } from './deps.js';
import { limitsFor } from './limits.js';
import { withMcp } from './mcp.js';

/** Changing the code on a pull request's own branch, whoever asked for it. */

const MAX_DIFF = 60_000;
const MAX_TALK = 20_000;

export interface PullAt {
  owner: string;
  repo: string;
  pullNumber: number;
}

/** The lock every flow that pushes to a pull request's branch takes its turn on. */
export const branchKey = (at: PullAt): string => `branch:${at.owner}/${at.repo}#${at.pullNumber}`;

/** Whether the branch lives in this repository. A fork's branch is only a name here, and maybe the name of something else. */
export function isOwnBranch(at: PullAt, headRepo: string | undefined): boolean {
  return headRepo?.toLowerCase() === `${at.owner}/${at.repo}`.toLowerCase();
}

export function describeThread(thread: readonly ReviewComment[]): string {
  const [first] = thread;
  if (!first) return '';
  return (
    `On ${first.path}${first.line ? `:${first.line}` : ''}, these lines:\n\n` +
    `\`\`\`diff\n${first.hunk.slice(-4000)}\n\`\`\`\n\n` +
    thread.map((c) => `@${c.login}: ${stripHidden(c.body)}`).join('\n\n').slice(-MAX_TALK)
  );
}

/** Everything somebody reading the pull request would have in front of them. */
export async function pullContext(deps: HandlerDeps, at: PullAt, pr: { title: string; body: string | null }): Promise<string> {
  const [diff, comments] = await Promise.all([
    fetchPrDiff(deps.octokit, at.owner, at.repo, at.pullNumber),
    peopleSaid(deps, { ...at, issueNumber: at.pullNumber }),
  ]);
  const discussion = comments.map((c) => `@${c.user}: ${stripHidden(c.body)}`).join('\n\n').slice(-MAX_TALK);
  return [
    `You are working on the branch of pull request #${at.pullNumber}: ${stripHidden(pr.title)}`,
    UNTRUSTED_NOTE,
    `Description:\n${pr.body ? stripHidden(pr.body) : '(none)'}`,
    `What it changes so far:\n\n\`\`\`diff\n${diff.slice(0, MAX_DIFF)}\n\`\`\``,
    discussion ? `Discussion:\n${discussion}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export interface BranchJob {
  at: PullAt;
  branch: string;
  context: string;
  /** What to do, given what `prepare` found. */
  request(prepared: string): string;
  message(result: AgentResult): string;
  /** Offer the MCP tools the repository chose. */
  mcp?: boolean;
  /** For `runAgent`: what is wrong with a final answer that cannot be used. */
  accept?(finalText: string): string | undefined;
  /** Runs in the fresh clone, before anything else. Returning undefined ends the job: there is nothing to do. */
  prepare?(ws: Workspace): Promise<string | undefined>;
  /** Replaces the ordinary commit. Returns whether there is something to push. */
  commit?(ws: Workspace, message: string): Promise<boolean>;
  /** Asked right before pushing, since a run takes minutes. False ends the job with nothing pushed. */
  stillWanted?(): Promise<boolean>;
}

export interface BranchDone {
  result: AgentResult;
  pushed: boolean;
  /** Says the run was cut short; empty when it was not. */
  warning: string;
  /** What the project's tests said about the commit; empty when nothing was pushed. */
  verified: string;
}

const TESTED = {
  none: 'No test suite detected, so this is not verified.',
  passed: '✅ Project tests pass after the change.',
  failed: '⚠️ Project tests did **not** pass after the change.',
};

/** Clone the branch, let the agent change it, test, commit and push. Never forces a push. Undefined when there was nothing to do, or it was called off. */
export async function changeBranch(deps: HandlerDeps, job: BranchJob): Promise<BranchDone | undefined> {
  const wsOps = deps.workspace ?? realWorkspace;
  const ws = await wsOps.clone({ owner: job.at.owner, repo: job.at.repo, ref: job.branch }, deps.token);
  try {
    const prepared = job.prepare ? await job.prepare(ws) : '';
    if (prepared === undefined) return undefined;
    await installDependencies(deps, ws.dir);
    const conventions = renderProjectContextBlock(await loadRepoInstructions(ws.dir));
    const text = (t: string): ContentPart => ({ type: 'text', text: t });
    const result = await withMcp(deps, job.at, job.mcp ? deps.mcp?.wanted : undefined, async (mcp) =>
      runAgent({
        client: deps.client,
        system: prompt(deps, mentionSystemPrompt()),
        initialContent: [
          text(await buildRepoMap(ws.dir)),
          ...(conventions ? [text(conventions)] : []),
          text(job.context),
          text(job.request(prepared)),
        ],
        tools: pick(deps, [...editToolset({ testCommand: deps.testCommand }), ...mcp]),
        limits: limitsFor(deps),
        cwd: ws.dir,
        ...(job.accept ? { accept: job.accept } : {}),
        onEvent: watch(deps, 'main', progress(deps.log)),
      }),
    );
    deps.run?.add(result);

    const stopped = stoppedEarly(result);
    const warning = stopped ? `⚠️ **This stopped before it was finished:** ${stopped}.\n\n` : '';
    const message = job.message(result);
    const committed = job.commit ? await job.commit(ws, message) : await wsOps.commitAll(ws, message);
    if (!committed) return { result, pushed: false, warning, verified: '' };

    const { passed } = await runProjectTests(deps, ws.dir);
    if (job.stillWanted && !(await job.stillWanted())) {
      deps.log(`the work on #${job.at.pullNumber} was called off; not pushing`);
      return undefined;
    }
    await wsOps.pushBranch(ws, job.branch);
    deps.run?.output('commit', { ref: job.branch, title: (message.split('\n')[0] ?? '').slice(0, 200) });
    return { result, pushed: true, warning, verified: passed === null ? TESTED.none : passed ? TESTED.passed : TESTED.failed };
  } finally {
    await ws.cleanup();
  }
}
