import { runAgent } from '../../agent/loop.js';
import { analyzeSystemPrompt } from '../../agent/prompts.js';
import { buildRepoMap } from '../../agent/repomap.js';
import { reviewToolset } from '../../agent/tools/registry.js';
import { buildIssueContent } from '../context.js';
import { realWorkspace } from '../workspace.js';
import { watch, progress, pick, withSkill, prompt, inFlight } from './agentRun.js';
import { peopleSaid } from './comments.js';
import { DISPLAY, type HandlerDeps } from './deps.js';
import { limitsFor, allowRun } from './limits.js';
import { costFooter, cleanSummary } from './render.js';

/**
 * Default issue behavior: investigate (read-only) and post ONE detailed diagnosis
 * comment (root cause + proposed fix). Does NOT open a PR — a maintainer requests
 * that with `/fix`. This is the "take a look and tell me what to fix" flow.
 */
export async function handleIssueAnalyze(
  deps: HandlerDeps,
  args: { owner: string; repo: string; defaultBranch: string; issueNumber: number; issueTitle: string; issueBody: string | null },
): Promise<void> {
  const { octokit, client, token, log } = deps;
  const lockKey = `analyze:${args.owner}/${args.repo}#${args.issueNumber}`;
  if (inFlight.has(lockKey)) {
    log(`Duplicate trigger for issue #${args.issueNumber}; already analyzing, skipping.`);
    return;
  }
  inFlight.add(lockKey);
  const wsOps = deps.workspace ?? realWorkspace;
  try {
    if (!(await allowRun(deps, args.owner, args.repo, args.issueNumber))) return;
    const comments = await peopleSaid(deps, args);

    // Acknowledge immediately, then edit THIS comment in place with the result (no spam).
    const ack = await octokit.rest.issues.createComment({
      owner: args.owner,
      repo: args.repo,
      issue_number: args.issueNumber,
      body: `👀 **${DISPLAY}** is analyzing issue #${args.issueNumber}… I'll update this comment with my findings shortly.`,
    });

    const ws = await wsOps.clone({ owner: args.owner, repo: args.repo, ref: args.defaultBranch }, token);
    try {
      const repoMap = await buildRepoMap(ws.dir);
      const initialContent = await buildIssueContent(
        { number: args.issueNumber, title: args.issueTitle, body: args.issueBody },
        comments,
        token,
        log,
      );
      initialContent.unshift({ type: 'text', text: repoMap });

      const result = await runAgent({
        client,
        system: await withSkill(deps, ws.dir, prompt(deps, analyzeSystemPrompt()), args.issueTitle),
        initialContent,
        tools: pick(deps, reviewToolset()), // read-only: no edits
        limits: limitsFor(deps),
        cwd: ws.dir,
        onEvent: watch(deps, 'main', progress(log)),
      });
      deps.run?.add(result);

      await octokit.rest.issues.updateComment({
        owner: args.owner,
        repo: args.repo,
        comment_id: ack.data.id,
        body:
          `### 🔍 ${DISPLAY} — analysis of #${args.issueNumber}\n\n` +
          `${cleanSummary(result.finalText, 4000)}\n\n` +
          `---\n_Want me to implement this and open a PR — with an automated **security + code review** and tests run on the change? Comment **\`/fix\`** and I'll do it._` +
          costFooter(result.usage, client.model, deps.showCost),
      });
    } finally {
      await ws.cleanup();
    }
  } finally {
    inFlight.delete(lockKey);
  }
}
