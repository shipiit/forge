import { promises as fs } from 'node:fs';
import path from 'node:path';
import { runAgent, type AgentResult } from '../../agent/loop.js';
import { proveSystemPrompt } from '../../agent/provePrompt.js';
import { detectBackend, isIsolating, sandboxMode } from '../../agent/sandbox.js';
import { runCommand } from '../../agent/tools/bash.js';
import { readInside, resolveInside } from '../../agent/tools/jail.js';
import { editToolset } from '../../agent/tools/registry.js';
import { NO_CAP } from '../../util/budget.js';
import { estimateCost } from '../../util/cost.js';
import { provesIt, readReproduction, type Proof } from '../proof.js';
import type { ReviewFinding } from '../review.js';
import { isSafeRef, realWorkspace, type Workspace } from '../workspace.js';
import { pick, progress, prompt, watch } from './agentRun.js';
import { installDependencies } from './checks.js';
import type { HandlerDeps } from './deps.js';
import { limitsFor } from './limits.js';
import type { PullRequest, ReviewArgs } from './review.js';

/** The most serious findings, and no more: each one is an agent run and two test runs. */
const MAX_PROOFS = 3;
const PROVE_ITER = 15;
const RUN_TIMEOUT_MS = 120_000;
const MAX_FILE_CHARS = 8_000;
const MAX_OUTPUT_CHARS = 1_500;

export interface Proofs {
  findings: ReviewFinding[];
  results: AgentResult[];
  tried: number;
  proven: number;
  /** Why nothing was tried although there was something to try. */
  skipped?: string;
}

interface Target {
  args: ReviewArgs;
  pr: PullRequest;
  /** What the review spent before this, which comes out of the same cap. */
  spent: AgentResult[];
}

/**
 * Try to reproduce the serious findings.
 *
 * An agent writes the reproduction; Forge runs it, in two fresh checkouts the
 * agent never touched. The agent's word that it fails is not used. A finding
 * nobody could reproduce is posted all the same: many real ones need a server,
 * a clock or a second user.
 */
export async function proveFindings(deps: HandlerDeps, t: Target, findings: ReviewFinding[]): Promise<Proofs> {
  const none: Proofs = { findings, results: [], tried: 0, proven: 0 };
  const serious = findings.filter((f) => !f.preExisting && (f.severity === 'critical' || f.severity === 'high'));
  if (!deps.proveFindings || serious.length === 0) return none;
  const fork = t.pr.head.repo?.full_name !== `${t.args.owner}/${t.args.repo}`;
  if (fork && !(sandboxMode() !== 'off' && isIsolating(await detectBackend()))) {
    return { ...none, skipped: 'the code comes from a fork, and this machine cannot isolate it' };
  }

  const results: AgentResult[] = [];
  const proofs = new Map<ReviewFinding, Proof>();
  let tried = 0;
  try {
    const ws = await checkout(deps, t, fork);
    try {
      for (const f of [...serious].sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical')).slice(0, MAX_PROOFS)) {
        const left = (deps.spendCapPerRunUsd ?? NO_CAP) - spentOn([...t.spent, ...results], deps.client.model);
        if (left <= 0) break;
        tried++;
        const result = await askForReproduction(deps, ws, f, left);
        results.push(result);
        const proof = await tryIt(deps, t, ws, result.finalText, fork);
        if (proof) proofs.set(f, proof);
        deps.log(`prove: "${f.title}" ${proof ? 'reproduced' : 'not reproduced'}`);
      }
    } finally {
      await ws.cleanup();
    }
  } catch (err) {
    deps.log(`prove: stopped (${err instanceof Error ? err.message : 'unknown'}); posting the findings as they are`);
  }
  const proven = findings.map((f) => {
    const proof = proofs.get(f);
    return proof ? { ...f, proof } : f;
  });
  return { findings: proven, results, tried, proven: proofs.size };
}

function spentOn(results: AgentResult[], model: string): number {
  return results.reduce((sum, r) => sum + estimateCost(r.usage, r.model ?? model).usd, 0);
}

/** A fresh checkout of the change, ready to run. */
async function checkout(deps: HandlerDeps, t: Target, fork: boolean, without = false): Promise<Workspace> {
  const { args, pr } = t;
  const ws = await (deps.workspace ?? realWorkspace).clone({ owner: args.owner, repo: args.repo, ref: pr.base.ref, pull: args.pullNumber }, deps.token);
  try {
    if (without) {
      if (!isSafeRef(pr.base.ref)) throw new Error('the base branch has a name git may misread');
      // Where the change started, not where the base is now: the difference would not be the change's.
      const start = (await ws.git.raw(['merge-base', 'HEAD', `origin/${pr.base.ref}`])).trim();
      await ws.git.raw(['checkout', '--detach', start]);
    }
    // Installing needs the network, and a fork chooses what an install runs.
    if (!fork) await installDependencies(deps, ws.dir);
    return ws;
  } catch (err) {
    await ws.cleanup();
    throw err;
  }
}

function askForReproduction(deps: HandlerDeps, ws: Workspace, f: ReviewFinding, maxSpendUsd: number): Promise<AgentResult> {
  const { file, startLine, endLine, title, body } = f;
  return runAgent({
    client: deps.client,
    system: prompt(deps, proveSystemPrompt()),
    initialContent: [{ type: 'text', text: `The finding:\n\n${JSON.stringify({ file, startLine, endLine, title, body }, null, 2)}` }],
    tools: pick(deps, editToolset({ testCommand: deps.testCommand })),
    limits: limitsFor(deps, PROVE_ITER, maxSpendUsd),
    cwd: ws.dir,
    onEvent: watch(deps, `prove:${file}:${endLine}:${title}`.slice(0, 80), progress(deps.log)),
  });
}

/** Run what the agent proposes with the change and without it, and keep it only when that shows the difference. */
async function tryIt(deps: HandlerDeps, t: Target, agent: Workspace, answer: string, fork: boolean): Promise<Proof | undefined> {
  const asked = readReproduction(answer);
  if (!asked) return undefined;
  const files: Proof['files'] = [];
  for (const file of asked.files) {
    const content = await readInside(agent.dir, file);
    if (content === undefined || content.length > MAX_FILE_CHARS) return undefined;
    files.push({ path: file, content });
  }
  const run = async (without: boolean) => {
    const ws = await checkout(deps, t, fork, without);
    try {
      // Only new files: one that replaces the project's code would be testing itself.
      if (!(await addFiles(ws.dir, files))) return { code: undefined, output: '' };
      return await exitOf(asked.command, ws.dir);
    } finally {
      await ws.cleanup();
    }
  };
  const withChange = await run(false);
  // The second run is only worth its time when the first one failed the right way.
  if (!provesIt(withChange.code, 0)) return undefined;
  const without = await run(true);
  if (!provesIt(withChange.code, without.code)) return undefined;
  const output = withChange.output.slice(-MAX_OUTPUT_CHARS).trim();
  return { command: asked.command, files, ...(output ? { output } : {}) };
}

/** False when a file is already there, or may not be written. */
async function addFiles(dir: string, files: Proof['files']): Promise<boolean> {
  try {
    for (const file of files) {
      const target = await resolveInside(dir, file.path);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, file.content, { flag: 'wx' });
    }
    return true;
  } catch {
    return false;
  }
}

async function exitOf(command: string, cwd: string): Promise<{ code: number | undefined; output: string }> {
  const parts = await runCommand(command, { cwd, supportsVision: false }, { timeoutMs: RUN_TIMEOUT_MS });
  const text = parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n');
  const code = /^exit_code: (\d+)\n/.exec(text);
  return { code: code ? Number(code[1]) : undefined, output: text.replace(/^exit_code: .*\n/, '') };
}

/** One sentence for the review, or nothing when no finding was worth trying. */
export function renderProofs(p: Pick<Proofs, 'tried' | 'proven' | 'skipped'>): string {
  if (p.skipped) return `\n\n<sub>🧪 Reproducing the findings was skipped: ${p.skipped}.</sub>`;
  if (p.tried === 0) return '';
  const rest = p.proven < p.tried ? ' One that was not reproduced can still be real.' : '';
  return `\n\n<sub>🧪 Reproduced ${p.proven} of ${p.tried} serious finding${p.tried === 1 ? '' : 's'} by running the code with and without this change.${rest}</sub>`;
}
