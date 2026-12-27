import { runAgent, type AgentResult } from '../../agent/loop.js';
import { fixSystemPrompt } from '../../agent/prompts.js';
import { buildRepoMap } from '../../agent/repomap.js';
import { orchestratorToolset } from '../../agent/subagent.js';
import { createWorkspaceScanner } from '../../agent/tools/security.js';
import { addUsage } from '../../util/cost.js';
import { buildIssueContent } from '../context.js';
import { loadRepoInstructions, renderProjectContextBlock } from '../conventions.js';
import { DEFAULT_BRANCH_PREFIX } from '../names.js';
import { composeFixPrBody, openPullRequest } from '../pr.js';
import { stoppedEarly } from '../verify.js';
import { realWorkspace } from '../workspace.js';
import { watch, progress, prompt, inFlight } from './agentRun.js';
import { installDependencies, runProjectTests } from './checks.js';
import { peopleSaid } from './comments.js';
import { DISPLAY, type HandlerDeps } from './deps.js';
import { limitsFor, allowRun } from './limits.js';
import { withWorkingComment } from './live.js';
import { withMcp } from './mcp.js';
import { costFooter, cleanSummary } from './render.js';
import { selfReview } from './selfReview.js';

export interface FixArgs {
  owner: string;
  repo: string;
  defaultBranch: string;
  issueNumber: number;
  issueTitle: string;
  issueBody: string | null;
}

export async function handleIssueFix(deps: HandlerDeps, args: FixArgs): Promise<void> {
  const lockKey = `fix:${args.owner}/${args.repo}#${args.issueNumber}`;
  if (inFlight.has(lockKey)) {
    deps.log(`Duplicate trigger for issue #${args.issueNumber}; already running, skipping.`);
    return;
  }
  inFlight.add(lockKey);
  try {
    await doIssueFix(deps, args);
  } finally {
    inFlight.delete(lockKey);
  }
}

async function doIssueFix(deps: HandlerDeps, args: FixArgs): Promise<void> {
  const { octokit, log } = deps;
  const branch = `${deps.branchPrefix ?? DEFAULT_BRANCH_PREFIX}issue-${args.issueNumber}`;

  if (!(await allowRun(deps, args.owner, args.repo, args.issueNumber))) return;

  // Idempotency: if a fix PR for this issue is already open, do nothing.
  const existing = await octokit.rest.pulls.list({
    owner: args.owner,
    repo: args.repo,
    head: `${args.owner}:${branch}`,
    state: 'open',
  });
  if (existing.data.length > 0) {
    log(`fix PR already open for issue #${args.issueNumber} (${existing.data[0]!.html_url}); skipping.`);
    deps.run?.skip('a fix PR is already open');
    return;
  }

  // Acknowledge immediately, then edit THIS comment in place with the result.
  const opening = `🛠️ **${DISPLAY}** is working on a fix for #${args.issueNumber} — investigating, editing, running tests, and opening a PR. I'll update this comment when done.`;
  await withWorkingComment(deps, args, opening, (d, finish) => fixInto(d, args, branch, finish));
}

async function fixInto(deps: HandlerDeps, args: FixArgs, branch: string, finish: (body: string) => Promise<void>): Promise<void> {
  const { octokit, client, token, log } = deps;
  const wsOps = deps.workspace ?? realWorkspace;
  const comments = await peopleSaid(deps, args);

  const ws = await wsOps.clone({ owner: args.owner, repo: args.repo, ref: args.defaultBranch }, token);
  try {
    await wsOps.createBranch(ws, branch);

    await installDependencies(deps, ws.dir);

    const repoMap = await buildRepoMap(ws.dir);
    const instructions = await loadRepoInstructions(ws.dir);
    if (instructions.found.length) log(`repo instructions: ${instructions.found.join(', ')}`);
    const initialContent = await buildIssueContent(
      { number: args.issueNumber, title: args.issueTitle, body: args.issueBody },
      comments,
      token,
      log,
    );
    const conventions = renderProjectContextBlock(instructions);
    if (conventions) initialContent.unshift({ type: 'text', text: conventions });
    initialContent.unshift({ type: 'text', text: repoMap });

    const fixLimits = limitsFor(deps);
    const delegated: AgentResult[] = [];
    const result = await withMcp(deps, args, deps.mcp?.wanted, async (mcp) =>
      runAgent({
        client,
        system: prompt(deps, fixSystemPrompt()),
        initialContent,
        // Orchestrator toolset: edit tools + spawn_subagent so big fixes can be split up.
        tools: [
          ...orchestratorToolset({
            client,
            limits: fixLimits,
            depth: 0,
            maxDepth: 2,
            testCommand: deps.testCommand,
            segment: (label) => watch(deps, label),
            onResult: (r) => delegated.push(r),
          }),
          ...mcp,
        ],
        limits: fixLimits,
        cwd: ws.dir,
        security: await createWorkspaceScanner(ws.dir),
        // The flows whose job is to change something: ending without having
        // used one of these is a stop, not a finish.
        actionTools: ['write_file', 'edit_file', 'multi_edit', 'apply_patch'],
        onEvent: watch(deps, 'main', progress(log)),
      }),
    ).catch((err: unknown) => {
      // What was handed on and finished was paid for, also when the main agent fails after it.
      for (const r of delegated) deps.run?.add(r);
      throw err;
    });
    for (const r of [result, ...delegated]) deps.run?.add(r);

    const { passed: testsPassed, output: testOutput } = await runProjectTests(deps, ws.dir);

    const summary = cleanSummary(result.finalText);
    const committed = await wsOps.commitAll(ws, `fix: ${args.issueTitle}\n\n${summary}`.slice(0, 2000));
    if (committed) deps.run?.output('commit', { ref: branch, title: `fix: ${args.issueTitle}`.slice(0, 200) });
    if (!committed) {
      await finish(`### 🤔 ${DISPLAY} — no change made\n\n${summary}`);
      return;
    }

    // Capture the diff once: used for self-review and the changed-files list.
    const diff = await wsOps.diffHead(ws);
    const changedFiles = [...diff.matchAll(/^\+\+\+ b\/(.+)$/gm)].map((m) => m[1]).filter((f) => f && f !== '/dev/null');

    // A fix run is several conversations (main + subagents + self-review); bill them together.
    const review = deps.selfReview && diff.trim() ? await selfReview(deps, ws.dir, args.issueTitle, diff) : undefined;
    const totalUsage = [...delegated.map((r) => r.usage), ...(review?.usage ? [review.usage] : [])].reduce(addUsage, result.usage);
    const selfReviewNote = review?.note ?? '';
    const stopped = stoppedEarly(result);
    const unfinished = stopped ? `> ⚠️ **This stopped before it was finished:** ${stopped}. Check that the change is complete.\n\n` : '';

    await wsOps.pushBranch(ws, branch);

    const verify =
      testsPassed === null ? 'No test suite detected — not auto-verified.'
      : testsPassed ? '✅ Project tests pass after the change.'
      : '⚠️ Tests did **not** pass — opened as a draft for review.';
    const filesBlock = changedFiles.length ? changedFiles.map((f) => `- \`${f}\``).join('\n') : '_(see the PR diff)_';

    const pr = await openPullRequest(octokit, {
      owner: args.owner,
      repo: args.repo,
      title: `Fix: ${args.issueTitle}`.slice(0, 250),
      body: unfinished + composeFixPrBody({ issueNumber: args.issueNumber, summary, testsPassed, testOutput: testOutput.slice(-3000) }) + selfReviewNote,
      head: branch,
      base: args.defaultBranch,
      draft: testsPassed === false || Boolean(review?.blocks) || Boolean(stopped),
    });
    deps.run?.output('pull_request', { url: pr.url, title: `Fix: ${args.issueTitle}`.slice(0, 250) });

    // Update the ack comment in place — root cause + reasoning, files, verification, PR link.
    await finish(
      `### 🔧 ${DISPLAY} — fix ready in ${pr.url}\n\n${unfinished}` +
      `**What I found & changed**\n\n${summary}\n\n` +
      `**Files changed**\n${filesBlock}\n\n` +
      `**Verification**\n${verify}\n\n` +
      `Review and merge ${pr.url} to apply the fix.` +
      (selfReviewNote ? `\n${selfReviewNote}` : '') +
      costFooter(totalUsage, client.model, deps.showCost),
    );
  } finally {
    await ws.cleanup();
  }
}
