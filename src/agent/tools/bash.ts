import { execa } from 'execa';
import { z } from 'zod';
import type { ContentPart } from '../../providers/types.js';
import { type Tool, type ToolContext, textPart } from './types.js';

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_CHARS = 30_000;

/**
 * Command substrings that are refused outright. A best-effort guard against
 * obvious destructive and outbound commands, not a boundary: another
 * interpreter (`node -e`, `python3`) gets past it, and the network is NOT
 * disabled. What keeps the server's secrets out of reach is `commandEnv`, not
 * this list. Patterns are matched against the command with its quotes and
 * backslashes removed too, since the shell joins `c""url` back into `curl`.
 */
const DENY_PATTERNS: RegExp[] = [
  /\brm\s+-rf\s+\/(?:\s|$)/, // rm -rf /
  /\b(curl|wget)\b/,
  /\bnc\b|\bnetcat\b/,
  /\bssh\b|\bscp\b/,
  /\b(shutdown|reboot|mkfs|dd)\b/,
  /:\(\)\s*\{.*\};:/, // fork bomb
  // pushing is done explicitly by the workspace layer, not the agent; git's own
  // options (`-C .`, `-c k=v`, `--no-pager`, `-p`) may sit between `git` and
  // `push`. The alternatives must not overlap, or `git -C -C -C …` backtracks
  // exponentially.
  /\bgit(?:\s+-[Cc]\s+\S+|\s+--[\w-]+(?:=\S+)?|\s+-[pP])*\s+push\b/,
];

function refused(command: string): boolean {
  const unquoted = command.replace(/["'\\]/g, '');
  return DENY_PATTERNS.some((pat) => pat.test(command) || pat.test(unquoted));
}

/**
 * The environment a workspace command sees: enough to install and test, none of
 * the server's secrets. The command runs code from the repository (install
 * scripts, its test suite), so it gets an allowlist, never `process.env`.
 */
export function commandEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const keep = [
    'PATH', 'HOME', 'USER', 'SHELL', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TZ', 'TERM', 'CI',
    'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS',
    'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy',
    'JAVA_HOME', 'GOROOT', 'GOPATH', 'CARGO_HOME', 'RUSTUP_HOME',
  ];
  const out: Record<string, string> = { GIT_TERMINAL_PROMPT: '0' };
  for (const k of keep) if (env[k]) out[k] = env[k]!;
  return out;
}

export interface RunBashOptions {
  timeoutMs?: number;
}

/** Core runner reused by `run_bash` and `run_tests`. */
export async function runCommand(
  command: string,
  ctx: ToolContext,
  opts: RunBashOptions = {},
): Promise<ContentPart[]> {
  if (refused(command)) {
    return [{ type: 'tool_result', toolCallId: '', content: `Command refused by sandbox policy: ${command}`, isError: true }];
  }

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Run in its own process group (detached) so we can kill the whole tree on
  // timeout. execa's built-in timeout only signals the shell; a grandchild like
  // `sleep` would survive and keep the output pipe open, hanging the call. We
  // manage the timeout ourselves and SIGKILL the negative pid (the group).
  const subprocess = execa(command, {
    cwd: ctx.cwd,
    shell: true,
    reject: false,
    detached: true,
    maxBuffer: 10 * 1024 * 1024,
    env: commandEnv(),
    extendEnv: false,
  });

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      if (subprocess.pid) process.kill(-subprocess.pid, 'SIGKILL');
    } catch {
      subprocess.kill('SIGKILL');
    }
  }, timeoutMs);

  try {
    const result = await subprocess;
    if (timedOut) {
      return [{ type: 'tool_result', toolCallId: '', content: `Command timed out after ${timeoutMs}ms: ${command}`, isError: true }];
    }
    const { stdout, stderr, exitCode } = result;
    let body = [stdout, stderr].filter(Boolean).join('\n');
    if (body.length > MAX_OUTPUT_CHARS) {
      body = body.slice(0, MAX_OUTPUT_CHARS) + `\n... (output truncated at ${MAX_OUTPUT_CHARS} chars)`;
    }
    return textPart(`exit_code: ${exitCode}\n${body}`);
  } catch (err) {
    if (timedOut) {
      return [{ type: 'tool_result', toolCallId: '', content: `Command timed out after ${timeoutMs}ms: ${command}`, isError: true }];
    }
    return [{ type: 'tool_result', toolCallId: '', content: `Command failed: ${(err as Error).message}`, isError: true }];
  } finally {
    clearTimeout(timer);
  }
}

export const runBash: Tool = {
  spec: {
    name: 'run_bash',
    description:
      'Run a shell command in the workspace. Do not run destructive or outbound network ' +
      'commands; obvious ones are refused. Returns exit code and combined stdout/stderr.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'The shell command to run.' },
        timeout_ms: { type: 'number', description: 'Optional timeout in milliseconds.' },
      },
      required: ['command'],
    },
  },
  async run(args, ctx): Promise<ContentPart[]> {
    const { command, timeout_ms } = z
      .object({ command: z.string(), timeout_ms: z.number().int().positive().optional() })
      .parse(args);
    return runCommand(command, ctx, { timeoutMs: timeout_ms });
  },
};
