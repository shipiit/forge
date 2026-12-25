import { createHash } from 'node:crypto';
import { runAgent } from '../../agent/loop.js';
import { mentionSystemPrompt } from '../../agent/prompts.js';
import { buildRepoMap } from '../../agent/repomap.js';
import { applySkill } from '../../agent/skills.js';
import { editToolset, reviewToolset, selectTools } from '../../agent/tools/registry.js';
import { createWorkspaceScanner } from '../../agent/tools/security.js';
import type { Routine } from '../../routines.js';
import { stripHidden, UNTRUSTED_NOTE } from '../context.js';
import { loadRepoInstructions, renderProjectContextBlock } from '../conventions.js';
import { DEFAULT_BRANCH_PREFIX } from '../names.js';
import { hasWriteAccess } from '../permissions.js';
import { openPullRequest } from '../pr.js';
import { realWorkspace } from '../workspace.js';
import { skillsFor, watch, progress, pick, prompt, inTurn, withLock } from './agentRun.js';
import { DISPLAY, type HandlerDeps } from './deps.js';
import { limitsFor } from './limits.js';
import { withMcp } from './mcp.js';
import { costFooter, cleanSummary } from './render.js';

export interface RoutineArgs {
  owner: string;
  repo: string;
  defaultBranch: string;
  routine: Routine;
  /** What somebody with write access typed after `/run <name>`: part of the request. */
  extra?: string;
  /** What another system sent along: something to read, never something to obey. */
  data?: string;
  /** Who caused the event it reacts to. It may be anybody, such as whoever opened a pull request. */
  reactsTo?: { login?: string };
  issueNumber?: number;
  /** ISO date for the report title; passed in, never read from a clock here. */
  date?: string;
}

/** The MCP servers for this run. None for an event a stranger caused, since what they wrote steers it. */
async function mcpFor(deps: HandlerDeps, args: RoutineArgs): Promise<string[] | undefined> {
  const wanted = args.routine.mcp ?? deps.mcp?.wanted;
  if (!wanted?.length || !args.reactsTo) return wanted;
  if (await hasWriteAccess(deps.octokit, args.owner, args.repo, args.reactsTo.login, deps.log)) return wanted;
  deps.log(`routine ${args.routine.name}: no MCP tools, because @${args.reactsTo.login ?? 'unknown'} cannot write to this repository`);
  return undefined;
}

/**
 * Run a saved routine. Started on a schedule (a workflow `schedule:` invokes
 * the Action), on demand (`/run <name>` in any thread), by a repository event
 * listed in the routine, or by a call to GitHub's API. All of them land here.
 */
export function handleRoutine(
  deps: HandlerDeps,
  args: RoutineArgs,
): Promise<void> {
  // The same call twice is a redelivery. Two different ones are both wanted, one after the other.
  const key = `routine:${args.owner}/${args.repo}:${args.routine.name}`;
  return withLock(`${key}:${args.issueNumber ?? ''}:${args.extra ?? ''}:${args.data ?? ''}`, deps.log, () => inTurn(key, () => doRoutine(deps, args)));
}

async function doRoutine(deps: HandlerDeps, args: RoutineArgs): Promise<void> {
  const { octokit, client, token, log } = deps;
  const r = args.routine;
  const wsOps = deps.workspace ?? realWorkspace;
  const ws = await wsOps.clone({ owner: args.owner, repo: args.repo, ref: args.defaultBranch }, token);

  try {
    const skills = await skillsFor(deps, ws.dir);
    const skill = r.skill ? skills.get(r.skill) : undefined;
    if (r.skill && !skill) {
      log(`routine ${r.name}: unknown skill "${r.skill}"; running with its prompt only.`);
    }

    const instructions = await loadRepoInstructions(ws.dir);
    const conventions = renderProjectContextBlock(instructions);
    const task = [r.prompt, args.extra].filter(Boolean).join('\n\n') || `Run the ${r.name} routine.`;

    const data = args.data ? stripHidden(args.data).trim() : '';

    let system = prompt(deps, mentionSystemPrompt());
    if (skill) system = applySkill(system, skill, task);

    const base = r.write ? editToolset({ testCommand: deps.testCommand }) : reviewToolset();
    const allowed = r.tools.length ? r.tools : (skill?.tools ?? []);

    const result = await withMcp(deps, args, await mcpFor(deps, args), async (mcp) =>
      runAgent({
        client,
        system,
        initialContent: [
          { type: 'text', text: await buildRepoMap(ws.dir) },
          ...(conventions ? [{ type: 'text' as const, text: conventions }] : []),
          { type: 'text', text: task },
          ...(data ? [{ type: 'text' as const, text: `What the system that started this sent along.\n${UNTRUSTED_NOTE}\n\n${data}` }] : []),
        ],
        tools: pick(deps, [...selectTools(base, { allowed }), ...mcp]),
        limits: limitsFor(deps),
        cwd: ws.dir,
        ...(r.write ? { security: await createWorkspaceScanner(ws.dir) } : {}),
        onEvent: watch(deps, 'main', progress(log)),
      }),
    );
    deps.run?.add(result);

    // A write routine ships its work as a PR — never a direct push.
    if (r.write) {
      // Calls overlap in time, so each one that brings something new has a branch of its own.
      const branch = `${deps.branchPrefix ?? DEFAULT_BRANCH_PREFIX}routine-${r.name}${args.data ? `-${createHash('sha256').update(args.data).digest('hex').slice(0, 8)}` : ''}`;
      await wsOps.createBranch(ws, branch);
      if (await wsOps.commitAll(ws, `chore(${r.name}): ${cleanSummary(result.finalText, 120)}`.slice(0, 200))) {
        await wsOps.pushBranch(ws, branch);
        const pr = await openPullRequest(octokit, {
          owner: args.owner,
          repo: args.repo,
          title: `${r.name}: automated update`.slice(0, 250),
          body: `${cleanSummary(result.finalText, 4000)}${costFooter(result.usage, client.model, deps.showCost)}`,
          head: branch,
          base: args.defaultBranch,
        });
        log(`routine ${r.name}: opened ${pr.url}`);
      } else {
        log(`routine ${r.name}: no changes to commit.`);
      }
    }

    const report =
      `### 🤖 ${DISPLAY} — routine \`${r.name}\`\n\n${cleanSummary(result.finalText, 4000)}` +
      costFooter(result.usage, client.model, deps.showCost);

    if (args.issueNumber) {
      // Started from a thread (`/run` or an event) — reply where it was asked.
      await octokit.rest.issues.createComment({
        owner: args.owner,
        repo: args.repo,
        issue_number: args.issueNumber,
        body: report,
      });
    } else if (r.report === 'issue') {
      // A scheduled run has no thread. Without this its findings would only
      // ever reach the Actions log, which nobody reads.
      try {
        const issue = await octokit.rest.issues.create?.({
          owner: args.owner,
          repo: args.repo,
          title: `${r.description || r.name} — ${args.date ?? 'scheduled run'}`.slice(0, 250),
          body: report,
          labels: ['forge:routine'],
        });
        log(`routine ${r.name}: reported in ${issue?.data.html_url ?? 'a new issue'}`);
      } catch (err) {
        log(`routine ${r.name}: could not open a report issue: ${(err as Error).message}`);
      }
    }
  } finally {
    await ws.cleanup();
  }
}
