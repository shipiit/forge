import { applyExtraPrompt } from '../../actionInputs.js';
import type { AgentEvent } from '../../agent/loop.js';
import { applySkill, resolveSkills, SKILL_DIRS } from '../../agent/skills.js';
import { selectTools } from '../../agent/tools/registry.js';
import type { Tool } from '../../agent/tools/types.js';
import { PROJECT_CONTEXT_FILES, REVIEW_INSTRUCTIONS_FILE, SECURITY_GUIDANCE_FILES } from '../conventions.js';
import type { HandlerDeps } from './deps.js';

/** Files whose content steers the agent, and so must come from trusted history. */
export function trustedPaths(deps: HandlerDeps): string[] {
  return [
    ...PROJECT_CONTEXT_FILES,
    REVIEW_INSTRUCTIONS_FILE,
    ...SECURITY_GUIDANCE_FILES,
    ...SKILL_DIRS,
    ...(deps.skillsPath ? [deps.skillsPath] : []),
  ];
}

/** Resolve every skill available to this run: built-ins, repo files, workflow-inline. */
export function skillsFor(deps: HandlerDeps, cwd: string) {
  return resolveSkills(cwd, { extraDir: deps.skillsPath, inline: deps.inlineSkill });
}

/**
 * The event listener for one agent segment: records it when a run is being
 * tracked, shows it when a comment follows along, and keeps whatever logging
 * the call site already did either way.
 */
export function watch(
  deps: HandlerDeps,
  phase = 'main',
  onEvent?: (e: AgentEvent) => void,
): ((e: AgentEvent) => void) | undefined {
  const { live } = deps;
  const listen = deps.run ? deps.run.listen(phase, onEvent) : onEvent;
  if (!live) return listen;
  return (e) => {
    live.heard(phase, e);
    listen?.(e);
  };
}

/**
 * Progress, one line per step.
 *
 * A run that prints nothing between "scanning" and "done" is indistinguishable
 * from one that has hung, and the person watching cannot tell which — so they
 * wait, or they cancel a job that was working. Observed on a real review: six
 * and a half minutes of silence on a provider that answers in two seconds a
 * turn. The model was fine; the log was the problem.
 *
 * Turn latency is the number that identifies where the time went. Twenty turns
 * at six seconds is a long review; one turn at four minutes is a sick endpoint.
 * They are the same wall-clock and completely different problems.
 */
export function progress(log: (m: string) => void): (e: AgentEvent) => void {
  return (e) => {
    if (e.type === 'tool') log(`tool: ${e.name}`);
    else if (e.type === 'deadline') {
      log(
        `stopped at the ${Math.round(e.elapsedMs / 60_000)} minute deadline after ${e.iterations} turn(s) — ` +
          `reporting what was found. Raise FORGE_RUN_DEADLINE_MS if this repository needs longer.`,
      );
    } else if (e.type === 'turn') {
      const secs = (e.latencyMs / 1000).toFixed(1);
      const cached = e.usage.cacheReadTokens ? `, ${e.usage.cacheReadTokens} cached` : '';
      log(
        `turn ${e.idx}: ${secs}s · ${e.usage.inputTokens} in${cached} / ${e.usage.outputTokens} out · ${e.stopReason}`,
      );
    }
  };
}

/** Apply the run's tool allow/deny selection to a toolset. */
export function pick(deps: HandlerDeps, tools: Tool[]): Tool[] {
  return selectTools(tools, deps.toolSelection ?? {});
}

/**
 * Apply a workflow-selected skill to a system prompt.
 *
 * `skill:` was only ever read by the mention and routine flows, so a workflow
 * that set it on a review or an issue analysis looked configured and changed
 * nothing. Returns the prompt untouched when no skill is selected or the name
 * does not resolve.
 */
export async function withSkill(deps: HandlerDeps, cwd: string, system: string, task = ''): Promise<string> {
  if (!deps.skillName && !deps.inlineSkill) return system;
  const skills = await skillsFor(deps, cwd);
  const skill = deps.skillName ? skills.get(deps.skillName.toLowerCase()) : deps.inlineSkill;
  if (!skill) {
    deps.log(`no skill named "${deps.skillName}" — continuing with the default prompt`);
    return system;
  }
  return applySkill(system, skill, task);
}

/** Apply the run's extra instructions to a system prompt. */
export function prompt(deps: HandlerDeps, base: string): string {
  return applyExtraPrompt(base, deps.extraPrompt);
}

/** Prevent duplicate concurrent runs for the same target (multiple triggers + smee re-delivery + spam). */
export const inFlight = new Set<string>();

const turns = new Map<string, Promise<unknown>>();

/**
 * Run `fn` after everything already waiting on the same key.
 *
 * For work that pushes to one branch: a review and a CI failure can arrive
 * together, and both deserve an answer, but not from two clones of one commit.
 */
export async function inTurn<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const before = turns.get(key) ?? Promise.resolve();
  const mine = before.then(fn, fn);
  turns.set(key, mine);
  try {
    return await mine;
  } finally {
    if (turns.get(key) === mine) turns.delete(key);
  }
}

/** Run `fn` only if no run with the same key is in flight; otherwise skip (dedup). */
export async function withLock(key: string, log: (m: string) => void, fn: () => Promise<void>): Promise<void> {
  if (inFlight.has(key)) {
    log(`Duplicate trigger (${key}); already running, skipping.`);
    return;
  }
  inFlight.add(key);
  try {
    await fn();
  } finally {
    inFlight.delete(key);
  }
}
