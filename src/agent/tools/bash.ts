import { promises as fs } from 'node:fs';
import path from 'node:path';
import { execa } from 'execa';
import { z } from 'zod';
import type { ContentPart } from '../../providers/types.js';
import { detectBackend, isIsolating, launch, sandboxEnv, sandboxHome, sandboxMode, type SandboxBackend } from '../sandbox.js';
import { type Tool, type ToolContext, textPart } from './types.js';

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_CHARS = 30_000;

/**
 * Command substrings that are refused outright. Matching text contains nothing by
 * itself — `node -e` can do whatever `curl` does — so the boundary is the sandbox
 * in agent/sandbox.ts. This gives the model an immediate, readable refusal.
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

export interface RunBashOptions {
  timeoutMs?: number;
  /** Let the command reach the network. Only for steps Forge chose, such as installing dependencies. */
  network?: boolean;
  /** Overrides the detected isolation; for tests. */
  backend?: SandboxBackend;
}

function refuse(content: string): ContentPart[] {
  return [{ type: 'tool_result', toolCallId: '', content, isError: true }];
}

/** Core runner reused by `run_bash` and `run_tests`. */
export async function runCommand(
  command: string,
  ctx: ToolContext,
  opts: RunBashOptions = {},
): Promise<ContentPart[]> {
  // The shell joins `c""url` back into `curl`, so the patterns see it that way too.
  const unquoted = command.replace(/["'\\]/g, '');
  if (DENY_PATTERNS.some((pat) => pat.test(unquoted))) {
    return refuse(`Command refused by sandbox policy: ${command}`);
  }
  for (const pat of DENY_PATTERNS) {
    if (pat.test(command)) {
      return refuse(`Command refused by sandbox policy: ${command}`);
    }
  }

  const mode = sandboxMode();
  const backend = opts.backend ?? (mode === 'off' ? 'none' : await detectBackend());
  if (mode === 'required' && !isIsolating(backend)) {
    return refuse('Command refused: FORGE_SANDBOX=required, and this machine cannot isolate commands.');
  }

  const cwd = await fs.realpath(ctx.cwd);
  const home = await sandboxHome(ctx.cwd);
  const env = sandboxEnv(home);
  const hasGit = await fs.lstat(path.join(cwd, '.git')).then((s) => s.isDirectory(), () => false);
  const start = await launch(command, { cwd, home, network: opts.network ?? false, hasGit, path: env.PATH ?? '' }, backend);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Run in its own process group (detached) so we can kill the whole tree on
  // timeout. execa's built-in timeout only signals the shell; a grandchild like
  // `sleep` would survive and keep the output pipe open, hanging the call. We
  // manage the timeout ourselves and SIGKILL the negative pid (the group).
  const subprocess = execa(start.file, start.args, {
    cwd,
    ...(start.uid !== undefined ? { uid: start.uid, gid: start.gid } : {}),
    reject: false,
    detached: true,
    maxBuffer: 10 * 1024 * 1024,
    env: { ...env, ...start.env },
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
      return refuse(`Command timed out after ${timeoutMs}ms: ${command}`);
    }
    const { stdout, stderr, exitCode } = result;
    let body = [stdout, stderr].filter(Boolean).join('\n');
    if (body.length > MAX_OUTPUT_CHARS) {
      body = body.slice(0, MAX_OUTPUT_CHARS) + `\n... (output truncated at ${MAX_OUTPUT_CHARS} chars)`;
    }
    return textPart(`exit_code: ${exitCode}\n${body}`);
  } catch (err) {
    if (timedOut) {
      return refuse(`Command timed out after ${timeoutMs}ms: ${command}`);
    }
    return refuse(`Command failed: ${(err as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

export const runBash: Tool = {
  spec: {
    name: 'run_bash',
    description:
      'Run a shell command in the workspace. It gets no credentials, .git is read-only, and it should ' +
      'expect no network beyond localhost. Returns exit code and combined stdout/stderr.',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description:
            'The shell command to run. Do not use the network even if it answers: not every machine can block the network.',
        },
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
