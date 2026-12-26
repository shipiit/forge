import { isBot } from './identity.js';
import { DEFAULT_BRANCH_PREFIX, isNamed, parseNames } from './names.js';
import type { RepoBits } from './router.js';

/**
 * Looking after a pull request until it is merged: which events matter, and
 * what is remembered between them. No I/O.
 *
 * Forge keeps no database, so the state is one of its own comments. A label
 * would be simpler, but anybody with triage rights can add a label, and this
 * makes Forge push commits.
 */

/** Helps find stewarded pull requests in a list. It grants nothing. */
export const STEWARD_LABEL = 'forge:steward';
export const STEWARD_MARKER = '<!-- forge-steward:';

const MAX_LOG = 12;

export interface StewardState {
  on: boolean;
  /** Commits it has pushed, over the life of the pull request. */
  pushes: number;
  /** What it did, oldest first. */
  log: string[];
}

/** Whose pull requests it looks after without being asked. */
export interface StewardAuto {
  /** Those of people with write access, from the start. */
  people: boolean;
  /** Those of these bots, once a check fails. */
  bots: string[];
}

export const NO_STEWARD_AUTO: StewardAuto = { people: false, bots: [] };

/** Read `steward_auto:` from agent.yml. Anything it does not understand starts nothing. */
export function parseStewardAuto(raw: unknown): StewardAuto {
  if (raw === true) return { people: true, bots: [] };
  if (typeof raw !== 'object' || raw === null) return NO_STEWARD_AUTO;
  return { people: Reflect.get(raw, 'people') === true, bots: parseNames(Reflect.get(raw, 'bots')) ?? [] };
}

export type StewardTask =
  | { kind: 'start' | 'stop'; pullNumber: number; by: string }
  /** A pull request nobody asked about, which the settings may put in its care. */
  | { kind: 'auto'; pullNumber: number }
  | { kind: 'ci'; pullNumber: number; headBranch: string; headSha: string }
  | { kind: 'review'; pullNumber: number; reviewId: number; reviewer: string; /** It approves the pull request as it is. */ approves: boolean; body: string; /** A review bot's, which the settings name. */ isBot?: true }
  /** `mergedPull` is the pull request whose merge moved the branch, when one did. */
  | { kind: 'base'; branch: string; mergedPull?: number };

export function parseSteward(body: string | undefined): StewardState | undefined {
  const at = body?.lastIndexOf(STEWARD_MARKER) ?? -1;
  if (!body || at < 0) return undefined;
  const json = body.slice(at + STEWARD_MARKER.length, body.indexOf('-->', at));
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null || !('on' in raw) || typeof raw.on !== 'boolean') return undefined;
  const pushes = 'pushes' in raw && typeof raw.pushes === 'number' ? raw.pushes : 0;
  const log = 'log' in raw && Array.isArray(raw.log) ? raw.log.filter((l): l is string => typeof l === 'string') : [];
  return { on: raw.on, pushes, log };
}

export function renderSteward(state: StewardState, maxPushes: number, name = 'ShipIT Forge'): string {
  const log = state.log.slice(-MAX_LOG);
  // A log line must not be able to end the comment that holds it.
  const saved = JSON.stringify({ ...state, log }).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  const what = state.on
    ? `### 🧭 ${name} is looking after this pull request\n\nIt fixes failing CI, answers reviews from people with write access, and ` +
      `resolves conflicts with the base branch. It never merges, approves or force-pushes. Commits pushed: ${state.pushes} of ${maxPushes}. ` +
      `Comment \`/steward stop\` to end it.`
    : `### 🧭 ${name} is no longer looking after this pull request\n\nComment \`/steward\` to start again.`;
  return [what, log.map((l) => `- ${l}`).join('\n'), `${STEWARD_MARKER} ${saved} -->`].filter(Boolean).join('\n\n');
}

const MAY_START = new Set(['opened', 'reopened', 'ready_for_review', 'synchronize']);

export interface StewardOptions {
  auto?: StewardAuto;
  /** Review bots whose findings it answers. */
  reviewers?: readonly string[];
  branchPrefix?: string;
  mentionHandle: string;
}

/** What an event means to the steward, before asking whether the pull request has one. */
export function stewardTasks(eventName: string, payload: any, bits: RepoBits, opts: StewardOptions): StewardTask[] {
  const action: unknown = payload?.action;
  switch (eventName) {
    case 'issue_comment': {
      if (action !== 'created' || !payload.issue?.pull_request) return [];
      let body = String(payload.comment?.body ?? '').trim();
      if (body.toLowerCase().startsWith(opts.mentionHandle.toLowerCase())) body = body.slice(opts.mentionHandle.length).trim();
      const m = body.match(/^\/steward(?![\w-])[ \t]*(stop\b)?/i);
      if (!m) return [];
      return [{ kind: m[1] ? 'stop' : 'start', pullNumber: payload.issue.number, by: String(payload.sender?.login ?? '') }];
    }
    case 'pull_request_review': {
      const { review, pull_request: pr } = payload;
      const byBot = isBot({ login: review?.user?.login });
      if (action !== 'submitted' || !review || pr?.state !== 'open' || (byBot && !isNamed(review.user.login, opts.reviewers ?? []))) return [];
      return [{ kind: 'review', pullNumber: pr.number, reviewId: review.id, reviewer: String(review.user?.login ?? ''), approves: review.state === 'approved', body: String(review.body ?? ''), ...(byBot ? { isBot: true as const } : {}) }];
    }
    case 'check_suite':
    case 'workflow_run': {
      const run = payload[eventName];
      if (action !== 'completed' || run?.conclusion !== 'failure' || !Array.isArray(run.pull_requests)) return [];
      return run.pull_requests.flatMap((pr: any): StewardTask[] => {
        const headBranch = String(pr.head?.ref ?? run.head_branch ?? '');
        // Forge's own branches are fixed with or without a steward; the router sees to those.
        return headBranch.startsWith(opts.branchPrefix ?? DEFAULT_BRANCH_PREFIX) ? [] : [{ kind: 'ci', pullNumber: pr.number, headBranch, headSha: String(pr.head?.sha ?? run.head_sha ?? '') }];
      });
    }
    case 'push': {
      const branch = /^refs\/heads\/(.+)$/.exec(String(payload.ref ?? ''))?.[1];
      return branch && !payload.deleted ? [{ kind: 'base', branch }] : [];
    }
    case 'pull_request': {
      const pr = payload.pull_request;
      // The cheap half of the question. The rest is asked of GitHub, in `mayAdopt`.
      const isOwn = String(pr?.head?.repo?.full_name ?? '').toLowerCase() === `${bits.owner}/${bits.repo}`.toLowerCase();
      if (opts.auto?.people && typeof action === 'string' && MAY_START.has(action) && isOwn && !pr.draft && !isBot({ login: pr.user?.login })) {
        return [{ kind: 'auto', pullNumber: pr.number }];
      }
      // The App is not subscribed to pushes everywhere, and a merge is the push that matters.
      return action === 'closed' && pr?.merged ? [{ kind: 'base', branch: String(pr.base?.ref ?? bits.defaultBranch), mergedPull: pr.number }] : [];
    }
    default:
      return [];
  }
}
