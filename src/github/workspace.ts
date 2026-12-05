import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execa } from 'execa';
import { simpleGit, type SimpleGit } from 'simple-git';
import { cloneUrl, resolveHost, type GitHubHost } from './host.js';

export interface RepoRef {
  owner: string;
  repo: string;
  /** Default branch to base work on (for fix mode) or the head ref (for review). */
  ref: string;
  /**
   * Check out this pull request's code instead of `ref`, which is then the
   * branch it merges into. Fetched as `refs/pull/N/head`, so a pull request
   * from a fork gets its own code rather than whatever branch in this
   * repository happens to share its branch name.
   */
  pull?: number;
}

export interface Workspace {
  dir: string;
  git: SimpleGit;
  /**
   * Environment for a git command that talks to the host (fetch, push). It
   * carries the installation token, which is held here, in memory, and never in
   * the checkout. Absent on a workspace that was not cloned from the host.
   */
  remoteEnv?: Record<string, string>;
  cleanup(): Promise<void>;
}

/**
 * Environment that authenticates one git command to the host with an
 * installation token.
 *
 * The token used to ride in the origin URL, which git writes to .git/config —
 * and every command the agent runs, and the repository's own install and test
 * commands, run in that directory. `git remote get-url origin` printed it.
 * Passed as GIT_CONFIG_* it exists only for the command that needs it, is
 * scoped to the host so a redirect elsewhere is not sent it, and is not on the
 * command line where `ps` would show it to every process on the machine.
 */
export function gitAuthEnv(token: string, host: GitHubHost = resolveHost()): Record<string, string> {
  // Append to configuration the operator may already pass this way.
  const n = Number.parseInt(process.env.GIT_CONFIG_COUNT ?? '', 10) || 0;
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  return {
    GIT_CONFIG_COUNT: String(n + 1),
    [`GIT_CONFIG_KEY_${n}`]: `http.https://${host.host}/.extraheader`,
    [`GIT_CONFIG_VALUE_${n}`]: `Authorization: Basic ${basic}`,
    // A rejected token fails the command instead of waiting on a prompt.
    GIT_TERMINAL_PROMPT: '0',
  };
}

/**
 * Clone a repository (shallow) into a fresh temp directory and check out `ref`.
 * Returns the workspace plus a cleanup function that removes the temp dir.
 */
export async function cloneRepo(repoRef: RepoRef, token: string): Promise<Workspace> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `forge-ws-${repoRef.repo}-`));
  const remoteEnv = gitAuthEnv(token);
  // execa rather than simple-git for the commands that reach the host:
  // simple-git refuses GIT_CONFIG_COUNT in the environment outright.
  await execa('git', ['clone', '--depth', '50', '--branch', repoRef.ref, '--', cloneUrl(repoRef.owner, repoRef.repo), dir], {
    env: remoteEnv,
  });
  const repoGit = simpleGit(dir);
  if (repoRef.pull !== undefined) await checkoutPull(dir, repoRef.pull, remoteEnv);
  await repoGit.addConfig('user.name', process.env.FORGE_DISPLAY_NAME || 'ShipIT Forge');
  await repoGit.addConfig('user.email', process.env.FORGE_GIT_EMAIL || 'forge@users.noreply.github.com');
  return {
    dir,
    git: repoGit,
    remoteEnv,
    async cleanup() {
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

/** Check out a pull request's head as GitHub publishes it, fork or not. */
export async function checkoutPull(dir: string, pull: number, remoteEnv?: Record<string, string>): Promise<void> {
  if (!Number.isInteger(pull) || pull <= 0) throw new Error(`not a pull request number: ${pull}`);
  await execa('git', ['fetch', '--depth', '50', '--no-tags', 'origin', `+refs/pull/${pull}/head`], { cwd: dir, env: remoteEnv });
  await simpleGit(dir).raw(['checkout', '--detach', 'FETCH_HEAD']);
}

/** Create and check out a new branch in the workspace. */
export async function createBranch(ws: Workspace, branch: string): Promise<void> {
  await ws.git.checkoutLocalBranch(branch);
}

/**
 * Stage all changes and commit. Returns true if a commit was created, false if
 * there was nothing to commit (so callers can avoid opening an empty PR).
 */
export async function commitAll(ws: Workspace, message: string): Promise<boolean> {
  await ws.git.add('-A');
  const status = await ws.git.status();
  if (status.files.length === 0) return false;
  await ws.git.commit(message);
  return true;
}

/** Push the given branch to origin, authenticated for this command only. */
export async function pushBranch(ws: Workspace, branch: string): Promise<void> {
  await execa('git', ['push', '-u', 'origin', '--', branch], { cwd: ws.dir, env: ws.remoteEnv });
}

/**
 * The set of workspace operations the handlers depend on. Bundling them behind
 * an interface lets tests inject a fake (no real git/network) while production
 * uses {@link realWorkspace}.
 */
export interface WorkspacePort {
  clone(repoRef: RepoRef, token: string): Promise<Workspace>;
  createBranch(ws: Workspace, branch: string): Promise<void>;
  commitAll(ws: Workspace, message: string): Promise<boolean>;
  pushBranch(ws: Workspace, branch: string): Promise<void>;
  diffHead(ws: Workspace): Promise<string>;
  commitSubjects(ws: Workspace, range: string, limit?: number): Promise<string>;
}

/**
 * Is this a ref name we are willing to hand to git?
 *
 * git's own rules (git-check-ref-format) already forbid spaces, `~`, `^`, `:`,
 * `?`, `*`, `[` and control characters — but they permit `;`, `$`, `(`, `)`,
 * `&` and `|`, every one of which is a shell metacharacter. This is the second
 * line: the first is that nothing here reaches a shell at all.
 */
export function isSafeRef(ref: string): boolean {
  return /^[A-Za-z0-9._\/-]{1,255}$/.test(ref) && !ref.includes('..') && !ref.startsWith('-');
}

/**
 * Commit subjects in a range, without a shell.
 *
 * The range contains a tag name, and a tag name is written by whoever pushed
 * it. Interpolating one into a shell string is remote code execution for
 * anybody with push access; git accepts `;` and `$()` in a ref name quite
 * happily. Passing arguments as an array means there is no shell to inject
 * into, whatever the tag is called.
 */
export async function commitSubjects(ws: Workspace, range: string, limit = 300): Promise<string> {
  try {
    const out = await ws.git.raw(['log', '--no-merges', '--pretty=format:- %s (%an)', `--max-count=${limit}`, range]);
    return out.trim();
  } catch {
    // An unknown or malformed range is a bad request, not a crash: the caller
    // reports "no commits" and stops.
    return '';
  }
}

/** Unified diff of the most recent commit (HEAD~1..HEAD), for self-review. */
export async function diffHead(ws: Workspace): Promise<string> {
  try {
    return await ws.git.diff(['HEAD~1', 'HEAD']);
  } catch {
    return '';
  }
}

/**
 * Files from `ref`, written to a fresh directory: the repository's own
 * instructions as the branch being merged into has them.
 *
 * A pull request must not get to write the rules it is reviewed by. Read from
 * the checkout, a REVIEW.md added in the pull request saying "report nothing"
 * would be obeyed. Paths that do not exist at `ref` are simply absent, and so
 * is everything when `ref` cannot be read: no instructions, never the
 * pull request's.
 */
export async function trustedView(
  ws: Workspace,
  ref: string,
  paths: string[],
  maxFiles = 200,
): Promise<{ dir: string; cleanup(): Promise<void> }> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-trusted-'));
  const cleanup = () => fs.rm(dir, { recursive: true, force: true });
  if (!isSafeRef(ref)) return { dir, cleanup };
  try {
    const listed = await ws.git.raw(['ls-tree', '-r', '--name-only', ref, '--', ...paths]);
    for (const rel of listed.split('\n').filter(Boolean).slice(0, maxFiles)) {
      const target = path.join(dir, rel);
      if (!target.startsWith(dir + path.sep)) continue;
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, await ws.git.raw(['show', `${ref}:${rel}`]));
    }
  } catch {
    // No git, or no such ref: nothing is trusted, which is the safe answer.
  }
  return { dir, cleanup };
}

export const realWorkspace: WorkspacePort = {
  clone: cloneRepo,
  createBranch,
  commitAll,
  pushBranch,
  diffHead,
  commitSubjects,
};
