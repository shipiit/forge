import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execa } from 'execa';
import { isCredentialName } from '../util/resilience.js';

/**
 * Where the agent's shell commands run.
 *
 * A command the agent types, a repository's test suite and a package's install
 * script are all somebody else's code. Two separate things keep them away from
 * Forge's credentials: the environment they get names no secret, and, where the
 * machine can do it, the process sees only the workspace and has no network.
 *
 *   bwrap    Linux namespaces: own mounts, own processes, no network
 *   seatbelt macOS sandbox-exec: writes, reads of the home directory, network
 *   setuid   Linux as root without namespaces (a default Docker container):
 *            another user, so Forge's process and private files are out of
 *            reach. The network is not blocked.
 *   none     only the environment is clean
 */

export type SandboxBackend = 'bwrap' | 'seatbelt' | 'setuid' | 'none';
export type SandboxMode = 'auto' | 'required' | 'off';

export interface SandboxPlan {
  cwd: string;
  home: string;
  network: boolean;
  /** The workspace has a `.git` directory, which is mounted read-only. */
  hasGit: boolean;
  /** The PATH the command runs with; its tools must be readable. */
  path: string;
}

/** `nobody` on Debian, Ubuntu and Alpine. */
const UNPRIVILEGED = 65534;
const SEATBELT = '/usr/bin/sandbox-exec';

/** What a build or a test suite needs from the environment. Everything else is left out. */
const PASS =
  /^(PATH|LANG|LANGUAGE|LC_[A-Z]+|TZ|TERM|SHELL|USER|LOGNAME|CI|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS|HTTPS?_PROXY|https?_proxy|NO_PROXY|no_proxy|JAVA_HOME|GOROOT|RUSTUP_HOME|PYENV_ROOT|NVM_DIR)$/;

export function sandboxMode(env: NodeJS.ProcessEnv = process.env): SandboxMode {
  const raw = env.FORGE_SANDBOX?.trim().toLowerCase();
  return raw === 'off' || raw === 'required' ? raw : 'auto';
}

/** The whole environment of a sandboxed command. `FORGE_SANDBOX_ENV` names extra variables to pass. */
export function sandboxEnv(home: string, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const extra = new Set((env.FORGE_SANDBOX_ENV ?? '').split(/[\s,]+/).filter((n) => n && !isCredentialName(n)));
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && (PASS.test(name) || extra.has(name))) out[name] = value;
  }
  return { ...out, HOME: home, TMPDIR: path.join(home, 'tmp'), GIT_TERMINAL_PROMPT: '0' };
}

const homes = new Map<string, Promise<string>>();

/** A home directory for one workspace, kept between commands so package caches survive. */
export function sandboxHome(cwd: string): Promise<string> {
  const key = path.resolve(cwd);
  let home = homes.get(key);
  if (!home) {
    home = (async () => {
      const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'forge-home-')));
      await fs.mkdir(path.join(dir, 'tmp'));
      return dir;
    })();
    homes.set(key, home);
  }
  return home;
}

/** Remove a workspace's sandbox home. Safe to call when there is none. */
export async function disposeSandboxHome(cwd: string): Promise<void> {
  const key = path.resolve(cwd);
  const home = homes.get(key);
  homes.delete(key);
  if (home) await fs.rm(await home, { recursive: true, force: true });
}

const SYSTEM_DIRS = ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/etc', '/opt', '/nix'];

/**
 * Directories outside the system ones that hold the tools on PATH.
 *
 * A tool usually needs its prefix (`…/node/v22/lib` beside `…/node/v22/bin`),
 * but the prefix of `~/.cargo/bin` holds a registry token, so directly under a
 * home directory only the `bin` itself is exposed.
 */
export function toolDirs(pathEnv: string, realHome = os.homedir()): string[] {
  const out = new Set<string>();
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!path.isAbsolute(dir) || dir.split(path.sep).includes('node_modules')) continue;
    if (SYSTEM_DIRS.some((s) => dir === s || dir.startsWith(`${s}/`))) continue;
    const prefix = path.dirname(dir);
    const tooWide = path.basename(dir) !== 'bin' || prefix === '/' || prefix === realHome || path.dirname(prefix) === realHome;
    out.add(tooWide ? dir : prefix);
  }
  out.delete('/');
  out.delete(realHome);
  return [...out];
}

export function bwrapArgs(command: string, p: SandboxPlan): string[] {
  const ro = [...SYSTEM_DIRS, ...toolDirs(p.path), ...(p.network ? ['/run/systemd/resolve'] : [])];
  return [
    '--unshare-all',
    ...(p.network ? ['--share-net'] : []),
    '--die-with-parent',
    '--new-session',
    ...['--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp'],
    ...ro.flatMap((d) => ['--ro-bind-try', d, d]),
    ...['--bind', p.cwd, p.cwd, '--bind', p.home, p.home],
    ...(p.hasGit ? ['--ro-bind', path.join(p.cwd, '.git'), path.join(p.cwd, '.git')] : []),
    ...['--chdir', p.cwd, '/bin/sh', '-c', command],
  ];
}

/** Later rules win, so each deny is followed by the exceptions to it. */
export function seatbeltProfile(p: SandboxPlan): string {
  const q = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const under = (dirs: string[]) => dirs.map((d) => `(subpath ${q(d)})`).join(' ');
  const own = [p.cwd, p.home];
  const hidden = [os.homedir(), realTmp(), process.cwd()];
  return [
    '(version 1)',
    '(allow default)',
    '(deny appleevent-send)',
    '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.coreservices.launchservicesd"))',
    // Another process of the same user would hand over its environment, Forge's among them.
    '(deny process-info* (target others))',
    '(deny sysctl-read (sysctl-name-prefix "kern.procargs"))',
    '(deny file-write*)',
    `(allow file-write* ${under(own)} (subpath "/dev"))`,
    ...(p.hasGit ? [`(deny file-write* ${under([path.join(p.cwd, '.git')])})`] : []),
    `(deny file-read-data ${under(hidden)})`,
    // Apple's git is a shim that looks the real one up here, and takes seconds without it.
    `(allow file-read-data ${under([...own, ...toolDirs(p.path)])} (literal ${q(path.join(realTmp(), 'xcrun_db'))}))`,
    ...(p.network
      ? []
      : [
          '(deny network*)',
          // Bind and inbound only: an outbound socket has no local address yet, so
          // `network*` here would match it and allow every connection.
          '(allow network-bind network-inbound (local ip "*:*"))',
          '(allow network-outbound (remote ip "localhost:*"))',
          `(allow network* ${under(own)})`,
        ]),
  ].join('\n');
}

/** macOS hands out `/var/…` for what the kernel calls `/private/var/…`. */
function realTmp(): string {
  const dir = path.resolve(os.tmpdir());
  return process.platform === 'darwin' && dir.startsWith('/var/') ? `/private${dir}` : dir;
}

async function works(file: string, args: string[]): Promise<boolean> {
  const attempt = () => execa(file, args, { reject: false, timeout: 10_000, env: sandboxEnv(os.tmpdir()), extendEnv: false });
  const first = await attempt();
  // A busy machine is no reason to go without isolation for the rest of the process.
  return (first.timedOut ? await attempt() : first).exitCode === 0;
}

/** Root in a container whose capabilities were dropped may not. */
async function canChangeUser(plan: SandboxPlan): Promise<boolean> {
  try {
    const { file, args, uid, gid } = await launch('true', plan, 'setuid');
    return (await execa(file, args, { uid, gid, reject: false, timeout: 10_000, env: sandboxEnv(plan.home), extendEnv: false })).exitCode === 0;
  } catch {
    return false;
  }
}

async function probe(): Promise<SandboxBackend> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'forge-probe-')));
  const plan: SandboxPlan = { cwd: dir, home: dir, network: false, hasGit: false, path: process.env.PATH ?? '' };
  try {
    if (process.platform === 'darwin') {
      return (await works(SEATBELT, ['-p', seatbeltProfile(plan), '/bin/sh', '-c', 'true'])) ? 'seatbelt' : 'none';
    }
    if (process.platform !== 'linux') return 'none';
    if (await works('bwrap', bwrapArgs('true', plan))) return 'bwrap';
    return process.getuid?.() === 0 && (await canChangeUser(plan)) ? 'setuid' : 'none';
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

let probed: Promise<SandboxBackend> | undefined;

/** The strongest isolation this machine offers. Found by trying it, once per process. */
export function detectBackend(): Promise<SandboxBackend> {
  probed ??= probe();
  return probed;
}

/** Whether a backend keeps a command from the network and the host's files. */
export function isIsolating(backend: SandboxBackend): boolean {
  return backend === 'bwrap' || backend === 'seatbelt';
}

/** One line for a log or `forge doctor`. */
export function describeSandbox(mode: SandboxMode, backend: SandboxBackend): string {
  if (mode === 'off') return 'off — agent commands run unisolated, with a clean environment';
  if (isIsolating(backend)) return `${backend} — no network, no host files`;
  if (mode === 'required') return `required but unavailable (${backend}) — agent commands will be refused`;
  if (backend === 'setuid') return 'setuid — commands run as an unprivileged user, but can reach the network';
  return 'none — clean environment only; install bubblewrap, or set FORGE_SANDBOX=required to refuse';
}

/**
 * Take a folder away from users who are neither its owner nor in its group.
 *
 * GitHub mounts the job's workspace into the Action's container. A checkout step
 * leaves the job's token in there, in a file anybody may read, and where commands
 * run as another user this is what keeps them out.
 */
export async function closeToOthers(dirs: Array<string | undefined>): Promise<void> {
  for (const dir of dirs) {
    const mode = dir ? await fs.stat(dir).then((s) => s.mode, () => undefined) : undefined;
    if (dir && mode !== undefined) await fs.chmod(dir, mode & 0o770);
  }
}

export interface Launch {
  file: string;
  args: string[];
  uid?: number;
  gid?: number;
  env?: Record<string, string>;
}

/** How to start `command` under a backend. */
export async function launch(command: string, plan: SandboxPlan, backend: SandboxBackend): Promise<Launch> {
  const shell = ['/bin/sh', '-c', command];
  if (backend === 'bwrap') return { file: 'bwrap', args: bwrapArgs(command, plan) };
  if (backend === 'seatbelt') return { file: SEATBELT, args: ['-p', seatbeltProfile(plan), ...shell] };
  if (backend === 'setuid') {
    // Everything but .git changes hands: the command may edit the code, not git's hooks. The
    // folder around it stays Forge's, and sticky, or .git could be swapped for another one.
    await fs.chown(plan.cwd, 0, UNPRIVILEGED);
    await fs.chmod(plan.cwd, 0o1770);
    const git = path.join(plan.cwd, '.git');
    // `-execdir` works from inside each folder, so a process left behind cannot
    // point a name elsewhere between the search and the change.
    const giveAway = ['-user', '0', '-execdir', 'chown', '-h', `${UNPRIVILEGED}:${UNPRIVILEGED}`, '{}', '+'];
    const tools = { env: { PATH: '/usr/sbin:/usr/bin:/sbin:/bin' }, extendEnv: false };
    await execa('find', [plan.cwd, '-mindepth', '1', '-path', git, '-prune', '-o', ...giveAway], tools);
    await execa('find', [plan.home, ...giveAway], tools);
    // Git refuses a repository owned by somebody else unless told it is expected.
    const env = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: plan.cwd };
    return { file: '/bin/sh', args: ['-c', command], uid: UNPRIVILEGED, gid: UNPRIVILEGED, env };
  }
  return { file: '/bin/sh', args: ['-c', command] };
}
