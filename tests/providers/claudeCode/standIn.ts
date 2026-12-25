import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Message {
  text?: string;
  calls?: Array<{ name: string; args?: Record<string, unknown> }>;
  stop?: string;
  hang?: true;
  exit?: number;
  stderr?: string;
  fail?: { error: string; result: string; status?: number };
}

export interface Script {
  turns: Message[][];
  /** Tools and servers `init` reports, when they are not Forge's own. */
  tools?: string[];
  servers?: Array<{ name: string; status: string }>;
  dieWith?: string;
}

interface Start {
  args: string[];
  env: Record<string, string>;
  cwd: string;
  cwdFiles: string[];
  system: string;
  pid: number;
}

/** A `claude` program in a folder of its own that plays `script`. */
export function standIn(script: Script) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'forge-stand-in-'));
  const bin = path.join(dir, 'claude');
  const log = path.join(dir, 'log.jsonl');
  copyFileSync(fileURLToPath(new URL('./standIn.mjs', import.meta.url)), bin);
  writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  writeFileSync(path.join(dir, 'script.json'), JSON.stringify({ log, script }));
  chmodSync(bin, 0o755);
  // The program may be in the middle of a line, or have only just made the file.
  const seen = <T>(kind: string): T[] =>
    existsSync(log)
      ? readFileSync(log, 'utf8').split('\n').slice(0, -1).map((l): { kind: string; data: T } => JSON.parse(l)).filter((e) => e.kind === kind).map((e) => e.data)
      : [];
  return {
    bin,
    env: { PATH: process.env.PATH, FORGE_CLAUDE_BIN: bin, CLAUDE_CODE_OAUTH_TOKEN: 'made-up-token-for-tests' } satisfies NodeJS.ProcessEnv,
    starts: () => seen<Start>('start'),
    servers: () => seen<{ url: string; headers: Record<string, string>; alwaysLoad: boolean; timeout: number }>('server'),
    tools: () => seen<Array<{ name: string; description: string; inputSchema: object; _meta?: Record<string, unknown> }>>('tools'),
    said: () => seen<{ message: { content: Array<{ type: string; text?: string; source?: unknown }> } }>('said').map((s) => s.message.content),
    answers: () => seen<{ result?: { content: Array<Record<string, unknown>>; isError?: boolean } }>('answer'),
  };
}

export const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
