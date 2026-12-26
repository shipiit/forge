import type { ActionInputs } from '../actionInputs.js';
import type { ForgeConfig } from '../config.js';
import { parseMcpServers } from '../mcp/servers.js';
import { secondVerifier } from '../providers/verifier.js';
import { scannersFor } from '../scan/index.js';
import { createRecorder, tracked, type Recorder, type RunTracker } from '../usage/index.js';
import { NO_CAP, parseCap } from '../util/budget.js';
import { heldByMonthlyCap } from './monthlyCap.js';
import type { PullAt } from './flows/branchWork.js';
import type { HandlerDeps } from './handlers.js';
import { resolveHost } from './host.js';
import { redactOutgoing } from './outgoing.js';
import type { Work } from './plan.js';
import { leftForPull, sayPullCapReached } from './pullCap.js';
import { signedWorkspace } from './signedCommits.js';

const READ_ONLY = { contents: 'read', issues: 'read', pull_requests: 'read', metadata: 'read' };

/**
 * An installation token for one repository, read-only unless the work pushes.
 *
 * An App installed on a whole organisation gets a token for all of it by
 * default. This is the token git is given, next to code nobody has reviewed.
 */
export async function scopedToken(
  auth: (options: Record<string, unknown>) => Promise<unknown>,
  repo: string,
  writes: boolean,
  log: (msg: string) => void,
): Promise<string> {
  const mint = async (extra: Record<string, unknown>): Promise<string> => {
    const res = await auth({ type: 'installation', repositoryNames: [repo], ...extra });
    const token: unknown = typeof res === 'object' && res !== null ? Reflect.get(res, 'token') : undefined;
    if (typeof token !== 'string' || !token) throw new Error('GitHub returned no token for this repository');
    return token;
  };
  if (writes) return mint({});
  try {
    return await mint({ permissions: READ_ONLY });
  } catch (err) {
    // GitHub refuses a permission the App was not granted. One repository still beats all of them.
    log(`read-only token refused (${err instanceof Error ? err.message : 'unknown'}); using this repository's token`);
    return mint({});
  }
}

/** Everything a handler needs, from the repository's settings and then the workflow's, which win. */
export function handlerDeps(
  base: Pick<HandlerDeps, 'octokit' | 'client' | 'token' | 'log'>,
  config: ForgeConfig,
  inputs: Partial<ActionInputs> = {},
  env: NodeJS.ProcessEnv = process.env,
): HandlerDeps {
  const verifier = secondVerifier({ provider: config.verifyProvider, model: config.verifyModel });
  const mcp = inputs.mcpServers
    ? parseMcpServers(inputs.mcpServers, { env, shared: false })
    : parseMcpServers(env.FORGE_MCP_SERVERS, { env, shared: true });
  mcp.problems.forEach(base.log);
  // A workflow that defines a server is the repository choosing it.
  const wanted = config.mcp ?? (inputs.mcpServers ? mcp.servers.map((s) => s.name) : []);
  return {
    ...base,
    mcp: { servers: mcp.servers, wanted },
    ...(verifier ? { verifier } : {}),
    octokit: redactOutgoing(base.octokit, [base.token]),
    maxIterations: inputs.maxTurns ?? config.maxIterations,
    ignorePaths: config.ignorePaths,
    testCommand: config.testCommand,
    sarifPath: config.sarifPath,
    maxNits: inputs.maxNits ?? config.maxNits,
    extraPrompt: inputs.extraPrompt,
    toolSelection: { allowed: inputs.allowedTools, disallowed: inputs.disallowedTools },
    skillName: inputs.skillName,
    inlineSkill: inputs.inlineSkill,
    skillsPath: inputs.skillsPath,
    stewardMaxPushes: config.stewardMaxPushes,
    historyPath: config.historyPath,
    historyMode: config.historyMode,
    spendCapPerRunUsd: config.spendCapPerRunUsd,
    spendCapPerMonthUsd: config.spendCapPerMonthUsd,
    spendCapPerPullUsd: config.spendCapPerPullUsd,
    serverCapPerMonthUsd: parseCap(env.FORGE_SPEND_CAP_MONTH),
    branchPrefix: config.branchPrefix,
    commentsFrom: { include: config.includeCommentsBy, exclude: config.excludeCommentsBy },
    maxRunsPerHour: config.maxRunsPerHour,
    showCost: config.showCost,
    liveProgress: config.liveProgress,
    findingsToIssues: config.findingsToIssues,
    findingsMinSeverity: config.findingsMinSeverity,
    findingsMaxIssues: config.findingsMaxIssues,
    selfReview: true,
    scanners: scannersFor(config),
    reviewDepth: config.reviewDepth,
    proveFindings: config.proveFindings,
    approvals: config.approvals,
    // The unwrapped client: a file's content must arrive as it was committed, and was checked for credentials then.
    ...(config.signedCommits ? { workspace: signedWorkspace(base.octokit, base.log) } : {}),
    externalScanners: config.externalScanners,
    auditSkills: config.auditSkills,
    scanBlockOn: config.scanBlockOn,
  };
}

export interface ExecuteOptions {
  surface: 'app' | 'action';
  /** What set it off, e.g. `pull_request.opened`. */
  trigger: string;
  actor?: string;
  skill?: string;
  log(msg: string): void;
  /** Where runs are recorded. Defaults to this process's own. */
  recorder?: Recorder;
  depsFor(work: Work): Promise<HandlerDeps>;
}

/**
 * Do the work, in order, recording each piece as a run of its own.
 *
 * One failure does not cancel the rest: a scanner that breaks is no reason to
 * lose the review. The first error is thrown at the end, so the event still fails.
 */
export async function execute(work: Work[], o: ExecuteOptions): Promise<void> {
  const errors: unknown[] = [];
  const recorder = o.recorder ?? createRecorder();
  for (const w of work) {
    o.log(`starting ${w.name} for ${w.owner}/${w.repo}`);
    try {
      const deps = await o.depsFor(w);
      if (w.wanted && !(await w.wanted(deps))) {
        o.log(`${w.name}: nothing to do`);
        continue;
      }
      const { name: _name, writes: _writes, free, onPull, wanted: _wanted, run, ...about } = w;
      const at = { owner: w.owner, repo: w.repo };
      const record = (what: typeof about, body: (tracker: RunTracker) => Promise<void>): Promise<void> =>
        tracked(
          {
            recorder,
            client: deps.client,
            meta: {
              host: resolveHost().host,
              surface: o.surface,
              trigger: o.trigger,
              ...(o.actor ? { actor: o.actor } : {}),
              ...(o.skill ? { skill: o.skill } : {}),
              ...what,
            },
          },
          body,
        );
      /** Within what is left for that pull request. */
      const spendOn = async (pull: PullAt, tracker: RunTracker, body: (d: HandlerDeps) => Promise<void>): Promise<void> => {
        const left = leftForPull(deps, pull, recorder);
        if (left > 0) return body({ ...deps, run: tracker, spendCapPerRunUsd: Math.min(deps.spendCapPerRunUsd ?? NO_CAP, left) });
        await sayPullCapReached(deps, pull, o.trigger);
        tracker.skip('spend cap for the pull request reached');
      };
      const forPull: HandlerDeps['forPull'] = (pull, body) => record({ ...at, flow: w.flow, prNumber: pull.pullNumber }, (tracker) => spendOn(pull, tracker, body));
      await record(about, async (tracker) => {
        if (free) return run({ ...deps, run: tracker });
        if (await heldByMonthlyCap(deps, w, recorder, o.trigger)) return tracker.skip('monthly spend cap reached');
        if (onPull) return spendOn({ ...at, pullNumber: onPull }, tracker, run);
        return run({ ...deps, run: tracker, forPull });
      });
    } catch (err) {
      o.log(`${w.name} failed: ${err instanceof Error ? err.message : 'unknown'}`);
      errors.push(err);
    }
  }
  if (errors.length) throw errors[0];
}
