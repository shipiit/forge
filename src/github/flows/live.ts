import type { AgentEvent } from '../../agent/loop.js';
import type { HandlerDeps } from './deps.js';

/** Showing, in the comment that said "on it", how far the work has come. */

/** Often enough to see that it moves, seldom enough for GitHub's limits on writing. */
const EVERY_MS = 15_000;

export interface LiveComment {
  /** Something happened in this phase of the run. Never throws. */
  heard(phase: string, event: AgentEvent): void;
  /** No edit starts after this, and none is still on its way when it resolves. */
  stop(): Promise<void>;
}

const PHASES: ReadonlyArray<[prefix: string, label: string]> = [
  ['finder', 'Looking for problems'],
  ['verify', 'Checking each finding'],
  ['prove', 'Reproducing findings'],
  ['self_review', 'Reviewing its own change'],
];
const labelOf = (phase: string): string => PHASES.find(([prefix]) => phase.startsWith(prefix))?.[1] ?? 'Working on it';

const DID: Readonly<Record<string, [one: string, many: string]>> = {
  read_file: ['file read', 'files read'],
  read_image: ['image read', 'images read'],
  search: ['search', 'searches'],
  glob: ['search', 'searches'],
  list_dir: ['folder listed', 'folders listed'],
  git_history: ['look at the history', 'looks at the history'],
  edit_file: ['edit', 'edits'],
  multi_edit: ['edit', 'edits'],
  write_file: ['edit', 'edits'],
  apply_patch: ['edit', 'edits'],
  run_tests: ['test run', 'test runs'],
  run_bash: ['command run', 'commands run'],
};
const OTHER: [string, string] = ['other step', 'other steps'];

function elapsed(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  return minutes ? `${minutes} min` : `${Math.round(ms / 1000)} s`;
}

/**
 * Follow a run in a comment it already has.
 *
 * These comments can be public, and what a tool is given is chosen by a model
 * that reads other people's text. So only counts are shown: no path, no
 * command, no name of a tool that is not Forge's own.
 */
export function liveComment(
  deps: Pick<HandlerDeps, 'octokit' | 'log' | 'now'>,
  at: { owner: string; repo: string; commentId: number },
  render: (progress: string) => string,
): LiveComment {
  const clock = deps.now ?? Date.now;
  const started = clock();
  const phases = new Map<string, Map<string, number>>();
  let last = started;
  let current = '';
  let isStopped = false;
  let sending: Promise<void> | undefined;

  const describe = (now: number): string => {
    const lines = [...phases].map(([label, done]) => {
      const did = [...done].map(([one, n]) => `${n} ${n === 1 ? one : (Object.values(DID).find((d) => d[0] === one) ?? OTHER)[1]}`).join(', ');
      return `- ${label === current ? '🔄' : '✅'} ${label}${did ? ` · ${did}` : ''}`;
    });
    return `${lines.join('\n')}\n\n<sub>${elapsed(now - started)} in. This comment updates while the work goes on.</sub>`;
  };

  return {
    heard(phase, event) {
      if (isStopped) return;
      current = labelOf(phase);
      const done = phases.get(current) ?? new Map<string, number>();
      phases.set(current, done);
      if (event.type === 'tool') {
        const [one] = DID[event.name] ?? OTHER;
        done.set(one, (done.get(one) ?? 0) + 1);
      }
      const now = clock();
      if (sending || now - last < EVERY_MS) return;
      last = now;
      sending = deps.octokit.rest.issues
        .updateComment({ owner: at.owner, repo: at.repo, comment_id: at.commentId, body: render(describe(now)) })
        .then(() => {}, (err: unknown) => deps.log(`progress not shown: ${err instanceof Error ? err.message : 'unknown'}`))
        .finally(() => { sending = undefined; });
    },
    async stop() {
      isStopped = true;
      await sending;
    },
  };
}

interface Issue {
  owner: string;
  repo: string;
  issueNumber: number;
}

/**
 * Post a comment that says the work began, follow the work in it, and let
 * `finish` turn it into the answer. If the work throws, it says that instead of
 * claiming for ever that somebody is still on it.
 */
export async function withWorkingComment(
  deps: HandlerDeps,
  at: Issue,
  opening: string,
  work: (deps: HandlerDeps, finish: (body: string) => Promise<void>) => Promise<void>,
): Promise<void> {
  const { issues } = deps.octokit.rest;
  const where = { owner: at.owner, repo: at.repo };
  const commentId = (await issues.createComment({ ...where, issue_number: at.issueNumber, body: opening })).data.id;
  const live = deps.liveProgress ? liveComment(deps, { ...where, commentId }, (progress) => `${opening}\n\n${progress}`) : undefined;
  let isAnswered = false;
  const finish = async (body: string): Promise<void> => {
    await live?.stop();
    await issues.updateComment({ ...where, comment_id: commentId, body });
    isAnswered = true;
  };
  try {
    await work(live ? { ...deps, live } : deps, finish);
  } catch (err) {
    // Clearing up can fail too, and that is no reason to lose the answer.
    if (isAnswered) throw err;
    await finish(`${opening}\n\n⚠️ An error stopped this before it was finished. The details are in the run log.`).catch(() => deps.log('could not update the comment after a failure'));
    throw err;
  }
}
