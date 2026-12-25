import { promises as fs } from 'node:fs';
import path from 'node:path';
import { simpleGit, type SimpleGit } from 'simple-git';

/**
 * Running git in a directory somebody else controls.
 *
 * A checkout is a pull request's files, and after a fix run it is also whatever
 * the agent's shell did to it. Git reads programs to execute out of its config
 * and hooks, so Forge's own git calls get a small environment, no hooks, and
 * the config as it was cloned.
 */

export interface GitAuth {
  /** URL of the repository the token is for. It is only ever sent to that host. */
  remote: string;
  token: string;
}

const PASS =
  /^(PATH|HOME|USER|LOGNAME|LANG|LC_[A-Z]+|TMPDIR|TZ|SSL_CERT_FILE|SSL_CERT_DIR|GIT_SSL_CAINFO|HTTPS?_PROXY|https?_proxy|NO_PROXY|no_proxy)$/;

/**
 * The environment for a git command. Settings travel in `GIT_CONFIG_*`, where
 * they outrank the repository's config and never touch the disk or the process
 * list, which is also how the token gets there.
 *
 * Nothing here vouches for a directory: where commands run as another user, git's
 * refusal of a repository that user made is what keeps its config from running.
 */
export function gitEnv(opts: { auth?: GitAuth } = {}, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = { GIT_TERMINAL_PROMPT: '0' };
  for (const [name, value] of Object.entries(env)) if (value !== undefined && PASS.test(name)) out[name] = value;

  const config: Array<[string, string]> = [
    ['core.hooksPath', '/dev/null'],
    ['core.fsmonitor', 'false'],
  ];
  if (opts.auth && /^https?:/.test(opts.auth.remote)) {
    const basic = Buffer.from(`x-access-token:${opts.auth.token}`).toString('base64');
    config.push([`http.${new URL(opts.auth.remote).origin}/.extraheader`, `AUTHORIZATION: basic ${basic}`]);
  }
  out.GIT_CONFIG_COUNT = String(config.length);
  config.forEach(([key, value], i) => {
    out[`GIT_CONFIG_KEY_${i}`] = key;
    out[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return out;
}

/** A git client using that environment. */
export function safeGit(env: Record<string, string>, dir?: string): SimpleGit {
  // simple-git refuses GIT_* variables and these settings from callers it cannot
  // vouch for. Here they are the ones `gitEnv` wrote, and they switch execution off.
  return simpleGit({
    ...(dir ? { baseDir: dir } : {}),
    allowEnvironment: Object.keys(env).filter((name) => name.startsWith('GIT_')),
    unsafe: { allowUnsafeConfigEnvCount: true, allowUnsafeHooksPath: true, allowUnsafeFsMonitor: true },
  }).env(env);
}

/**
 * Remember `.git/config` as cloned, and return a function that puts it back.
 *
 * The sandbox mounts `.git` read-only where it can. Where it cannot, this undoes
 * what a command may have changed before Forge runs git there again.
 */
export async function sealGitDir(dir: string): Promise<() => Promise<void>> {
  const gitDir = path.join(dir, '.git');
  const config = await fs.readFile(path.join(gitDir, 'config'));
  const { ino } = await fs.lstat(gitDir);
  return async () => {
    const now = await fs.lstat(gitDir).catch(() => undefined);
    if (!now?.isDirectory() || now.ino !== ino) throw new Error('.git was replaced during the run; refusing to use it');
    for (const name of ['commondir', 'config.worktree', 'config']) await fs.rm(path.join(gitDir, name), { recursive: true, force: true });
    await fs.writeFile(path.join(gitDir, 'config'), config, { flag: 'wx' });
  };
}
