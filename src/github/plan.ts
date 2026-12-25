import type { ActionInputs } from '../actionInputs.js';
import type { ForgeConfig } from '../config.js';
import { findRoutine, routinesForEvent, type Routine } from '../routines.js';
import type { Flow } from '../usage/index.js';
import {
  handleAudit,
  handleCiFailure,
  handleHistory,
  handleIssueAnalyze,
  handleIssueFix,
  handleMention,
  handlePrFollowup,
  handlePrReview,
  handleRelease,
  handleReviewStop,
  handleRoutine,
  handleScan,
  handleStaleApproval,
  handleSteward,
  hasApproval,
  type HandlerDeps,
} from './handlers.js';
import { REVIEW_CHECK, SCAN_CHECK } from './checkrun.js';
import type { RoutineArgs } from './flows/routine.js';
import { readDispatch, ROUTINE_EVENT } from './dispatch.js';
import { stewardWanted } from './flows/steward.js';
import { stewardTasks } from './steward.js';
import { prSubject, repoBits, routeEvent, type RepoBits, type Route } from './router.js';

/**
 * What an event sets off, decided in one place for both surfaces.
 *
 * The App and the Action used to decide separately, and a setting honoured by
 * one was ignored by the other. Everything here is pure: it reads the event and
 * the configuration, and returns the work without starting it.
 */

export interface Work {
  /** For logs: the flow, or `routine:<name>`. */
  name: string;
  flow: Flow;
  /** Whether it pushes, and so needs a token that can. */
  writes: boolean;
  /** Calls no model, so a spent budget is no reason to hold it. */
  free?: boolean;
  owner: string;
  repo: string;
  issueNumber?: number;
  prNumber?: number;
  routine?: string;
  /** Asked before a run is opened, for work an event may turn out not to need. */
  wanted?(deps: HandlerDeps): Promise<boolean>;
  run(deps: HandlerDeps): Promise<void>;
}

export interface PlanOptions {
  surface: 'app' | 'action';
  /** ISO date for reports when the event carries none. */
  today: string;
  /** What the workflow file asked for. */
  inputs?: Partial<ActionInputs>;
  /** The repository, for events whose payload may leave it out. */
  repository?: RepoBits;
}

const SCANNED = new Set(['opened', 'synchronize', 'reopened', 'ready_for_review']);

/** The routine a workflow file describes with `skill:`, `skill-prompt:` or `prompt:`. */
function workflowRoutine(inputs: Partial<ActionInputs>): Routine | undefined {
  const skill = inputs.inlineSkill?.name ?? inputs.skillName;
  if (!skill && !inputs.extraPrompt) return undefined;
  return {
    name: skill ?? 'workflow',
    ...(skill ? { skill } : {}),
    ...(inputs.extraPrompt ? { prompt: inputs.extraPrompt } : {}),
    manual: true,
    events: [],
    filters: [],
    tools: [],
    write: false,
    report: 'issue',
  };
}

const notManual = (r: Routine): string => `routine "${r.name}" is not manually runnable`;
const unknownRoutine = (name: string): string => `no routine named "${name}" in .github/agent.yml`;

/** The routines a cron or the "Run workflow" button starts. */
function timedRoutines(eventName: string, payload: any, config: ForgeConfig, inputs: Partial<ActionInputs>): Routine[] | string {
  const asked: unknown = payload?.inputs?.routine;
  const named = (typeof asked === 'string' && asked.trim()) || inputs.routine;
  if (named) {
    const routine = findRoutine(config.routines, named);
    return routine ? [routine] : unknownRoutine(named);
  }
  const own = workflowRoutine(inputs);
  if (own) return [own];
  const scheduled = config.routines.filter((r) => r.schedule);
  return eventName === 'schedule' ? scheduled.filter((r) => r.schedule === payload?.schedule) : scheduled;
}

function routineWork(routine: Routine, bits: RepoBits, { today, baseBranch }: { today: string; baseBranch?: string }, on?: number, sent: Pick<RoutineArgs, 'extra' | 'data' | 'reactsTo'> = {}): Work {
  return {
    name: `routine:${routine.name}`,
    flow: 'routine',
    writes: routine.write,
    owner: bits.owner,
    repo: bits.repo,
    routine: routine.name,
    ...(on ? { issueNumber: on } : {}),
    run: (d) => handleRoutine(d, { ...bits, ...(routine.write && baseBranch ? { defaultBranch: baseBranch } : {}), routine, date: today, ...sent, ...(on ? { issueNumber: on } : {}) }),
  };
}

/** The routines a call to the API starts: the one it names, or those that list its event type. */
function dispatchWork(payload: unknown, config: ForgeConfig, bits: RepoBits, today: string): Work[] | string {
  const call = readDispatch(payload);
  const start = (r: Routine): Work => routineWork(r, bits, { today, baseBranch: config.baseBranch }, call.issueNumber, call.data ? { data: call.data } : {});
  if (call.eventType !== ROUTINE_EVENT) {
    const listed = routinesForEvent(config.routines, 'repository_dispatch', call.eventType);
    return listed.length ? listed.map(start) : `no routine lists repository_dispatch.${call.eventType}`;
  }
  if (!call.routine) return 'name the routine to start in client_payload.routine';
  const routine = findRoutine(config.routines, call.routine);
  if (!routine) return unknownRoutine(call.routine);
  return routine.manual ? [start(routine)] : notManual(routine);
}

/** The work for one routed event. A reason instead means the command asked for something that is not there. */
function routedWork(route: Exclude<Route, { kind: 'none' }>, payload: any, config: ForgeConfig, today: string): Work[] | string {
  const at = { owner: route.owner, repo: route.repo };
  switch (route.kind) {
    case 'analyze':
      return [{ ...at, name: 'analyze', flow: 'analyze', writes: false, issueNumber: route.issueNumber, run: (d) => handleIssueAnalyze(d, route) }];
    case 'fix':
      return [{ ...at, name: 'fix', flow: 'fix', writes: true, issueNumber: route.issueNumber, run: (d) => handleIssueFix(d, { ...route, defaultBranch: config.baseBranch ?? route.defaultBranch }) }];
    case 'review':
      return [{ ...at, name: 'review', flow: 'review', writes: false, prNumber: route.pullNumber, run: (d) => handlePrReview(d, route) }];
    case 'review-stop':
      return [{ ...at, name: 'review-stop', flow: 'review', writes: false, free: true, prNumber: route.pullNumber, run: (d) => handleReviewStop(d, route) }];
    case 'followup':
      return [{ ...at, name: 'followup', flow: 'followup', writes: true, prNumber: route.pullNumber, run: (d) => handlePrFollowup(d, route) }];
    case 'mention':
      return [{ ...at, name: 'mention', flow: 'mention', writes: false, issueNumber: route.issueNumber, run: (d) => handleMention(d, route) }];
    case 'audit':
      return [{ ...at, name: 'audit', flow: 'audit', writes: false, issueNumber: route.issueNumber, run: (d) => handleAudit(d, { ...route, date: today }) }];
    case 'scan':
      return [{ ...at, name: 'scan', flow: 'audit', writes: false, free: true, issueNumber: route.issueNumber, run: (d) => handleScan(d, route) }];
    case 'ci':
      return route.pulls.map((p) => ({ ...at, name: 'ci', flow: 'ci', writes: true, prNumber: p.pullNumber, run: (d) => handleCiFailure(d, { ...at, ...p }) }));
    case 'history': {
      // The event carries the date; a clock is only the last resort.
      const when: unknown = payload?.pull_request?.merged_at ?? payload?.head_commit?.timestamp;
      const date = typeof when === 'string' ? when.slice(0, 10) : today;
      return [{ ...at, name: 'history', flow: 'history', writes: true, ...(route.pullNumber ? { prNumber: route.pullNumber } : {}), run: (d) => handleHistory(d, { ...route, date }) }];
    }
    case 'release':
      return [{ ...at, name: 'release', flow: 'release', writes: false, run: (d) => handleRelease(d, route) }];
    case 'routine': {
      const routine = findRoutine(config.routines, route.routine);
      if (!routine) return unknownRoutine(route.routine);
      if (!routine.manual) return notManual(routine);
      return [routineWork(routine, route, { today, baseBranch: config.baseBranch }, route.issueNumber, route.args ? { extra: route.args } : {})];
    }
  }
}

/**
 * The scan, which runs on every pull request whatever the review cadence is. It
 * costs no model call, and a credential pushed to a branch is already readable
 * by anyone who can clone the repository.
 */
function scanWork(eventName: string, payload: any, config: ForgeConfig, bits: RepoBits): Work[] {
  const pr = payload?.pull_request;
  if (eventName !== 'pull_request' || !pr || !SCANNED.has(payload.action)) return [];
  if (!config.secretScan && !config.codeScan && !config.depScan) return [];
  const args = { owner: bits.owner, repo: bits.repo, issueNumber: pr.number, pullNumber: pr.number, ref: pr.head?.ref ?? '', baseSha: pr.base?.sha };
  return [{ owner: bits.owner, repo: bits.repo, name: 'scan', flow: 'audit', writes: false, free: true, prNumber: pr.number, run: (d) => handleScan(d, args) }];
}

function stewardWork(eventName: string, payload: any, config: ForgeConfig, bits: RepoBits, mentionHandle: string): Work[] {
  if (!config.steward) return [];
  const at = { owner: bits.owner, repo: bits.repo };
  return stewardTasks(eventName, payload, bits, { mentionHandle, branchPrefix: config.branchPrefix }).map((task) => {
    const prNumber = task.kind === 'base' ? task.mergedPull : task.pullNumber;
    const args = { ...at, task, mentionHandle };
    return {
      ...at,
      name: `steward:${task.kind}`,
      flow: 'steward',
      writes: true,
      ...(task.kind === 'stop' ? { free: true } : {}),
      ...(prNumber ? { prNumber } : {}),
      wanted: (d) => stewardWanted(d, args),
      run: (d) => handleSteward(d, args),
    };
  });
}

/**
 * Withdrawing an approval that no longer fits. Apart from the review, because
 * not every push is reviewed, and a review can be skipped, capped or fail.
 */
function approvalWork(eventName: string, payload: any, config: ForgeConfig, bits: RepoBits): Work[] {
  const pullNumber: unknown = payload?.pull_request?.number;
  const moved = payload?.action === 'synchronize' || (payload?.action === 'edited' && payload?.changes?.base);
  if (config.approvals.mode !== 'approve' || eventName !== 'pull_request' || typeof pullNumber !== 'number' || !moved) return [];
  const at = { owner: bits.owner, repo: bits.repo, pullNumber };
  return [{ owner: at.owner, repo: at.repo, name: 'approval', flow: 'review', writes: false, free: true, prNumber: pullNumber, wanted: (d) => hasApproval(d, at), run: (d) => handleStaleApproval(d, at) }];
}

/** Re-run in the Checks tab. GitHub tells only the App whose check it is. */
function rerunWork(eventName: string, payload: any, config: ForgeConfig, bits: RepoBits, today: string): Work[] {
  if (payload?.action !== 'rerequested') return [];
  const start = (kind: 'review' | 'scan', pullNumber: number): Work[] => {
    const route: Route =
      kind === 'review'
        ? { kind, ...bits, pullNumber, securityOnly: false }
        : { kind, ...bits, issueNumber: pullNumber, pullNumber, ref: bits.defaultBranch };
    const work = routedWork(route, payload, config, today);
    return typeof work === 'string' ? [] : work;
  };
  if (eventName === 'check_suite') {
    const pulls: unknown = payload.check_suite?.pull_requests;
    return Array.isArray(pulls) ? pulls.flatMap((p) => [...start('scan', p.number), ...start('review', p.number)]) : [];
  }
  const id = String(payload.check_run?.external_id ?? '');
  const prefix = [REVIEW_CHECK, SCAN_CHECK].find((p) => id.startsWith(p) && /^\d+$/.test(id.slice(p.length)));
  return prefix ? start(prefix === REVIEW_CHECK ? 'review' : 'scan', Number(id.slice(prefix.length))) : [];
}

/** Everything one event starts, in order. `reason` says why when it is nothing. */
export function planWork(eventName: string, payload: any, config: ForgeConfig, opts: PlanOptions): { work: Work[]; reason: string } {
  const bits = repoBits(payload) ?? opts.repository;
  if (!bits) return { work: [], reason: 'no repository in payload' };

  if (eventName === 'schedule' || eventName === 'workflow_dispatch') {
    const routines = timedRoutines(eventName, payload, config, opts.inputs ?? {});
    if (typeof routines === 'string') return { work: [], reason: routines };
    return {
      work: routines.map((r) => routineWork(r, bits, { today: opts.today, baseBranch: config.baseBranch })),
      reason: 'no routine matches this schedule; set `skill`, `prompt` or `routine` in the workflow, or `routines:` in .github/agent.yml',
    };
  }

  if (eventName === 'repository_dispatch') {
    const called = dispatchWork(payload, config, bits, opts.today);
    return typeof called === 'string' ? { work: [], reason: called } : { work: called, reason: '' };
  }

  if (eventName === 'check_run' || payload?.action === 'rerequested') {
    return { work: rerunWork(eventName, payload, config, bits, opts.today), reason: 'not a check Forge can repeat' };
  }

  const mentionHandle = opts.inputs?.triggerPhrase ?? config.triggerPhrase;
  const steward = stewardWork(eventName, payload, config, bits, mentionHandle);
  // `@forge /steward` is a command, not a request to change the code.
  if (eventName === 'issue_comment' && steward.length) return { work: steward, reason: '' };

  const route = routeEvent(eventName, payload, {
    triggerLabel: config.triggerLabel,
    assigneeTrigger: config.assigneeTrigger,
    branchPrefix: config.branchPrefix,
    mentionHandle,
    autoFix: config.autoFix,
    analyzeNewIssues: opts.surface === 'app',
    autoReview: config.autoReview,
    reviewBehavior: config.reviewBehavior,
    filters: config.filters,
    historyEnabled: config.historyEnabled,
  });
  const routed = route.kind === 'none' ? route.reason : routedWork(route, payload, config, opts.today);
  const on: number | undefined = payload?.issue?.number ?? payload?.pull_request?.number;
  const subject = payload?.pull_request ? prSubject(payload.pull_request) : {};
  const reactions = routinesForEvent(config.routines, eventName, payload?.action, subject);
  return {
    work: [
      ...approvalWork(eventName, payload, config, bits),
      ...scanWork(eventName, payload, config, bits),
      ...(typeof routed === 'string' ? [] : routed),
      ...steward,
      ...reactions.map((r) => routineWork(r, bits, { today: opts.today, baseBranch: config.baseBranch }, on, { reactsTo: { login: payload?.sender?.login } })),
    ],
    reason: typeof routed === 'string' ? routed : '',
  };
}
