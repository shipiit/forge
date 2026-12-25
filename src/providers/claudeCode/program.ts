import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const INSTALL = 'npm install -g @anthropic-ai/claude-code';

export interface Program {
  file?: string;
  /** Why there is none to run. */
  problem?: string;
}

const within = (folder: string, file: string): boolean => {
  const rel = path.relative(folder, file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/** The real file behind `file`, when it can be run. */
function runnable(file: string): string | undefined {
  try {
    const real = realpathSync(file);
    accessSync(real, constants.X_OK);
    return statSync(real).isFile() ? real : undefined;
  } catch {
    return undefined;
  }
}

/** Folders whose files a pull request can write. A home folder is not one, even when Forge was started from it. */
function repositories(env: NodeJS.ProcessEnv): string[] {
  const home = realpath(os.homedir());
  return [env.GITHUB_WORKSPACE, process.cwd()]
    .filter((d): d is string => Boolean(d))
    .map(realpath)
    .filter((d) => d !== home && !within(d, home));
}

function realpath(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
}

/**
 * The installed `claude`, which is given the token.
 *
 * Forge does not bring its own copy: the terms for signing in with a
 * subscription cover the program Anthropic ships, installed by the person
 * whose subscription it is.
 */
export function findClaude(env: NodeJS.ProcessEnv = process.env): Program {
  const chosen = env.FORGE_CLAUDE_BIN?.trim();
  const candidates = chosen ? [chosen] : (env.PATH ?? '').split(path.delimiter).filter((d) => path.isAbsolute(d)).map((d) => path.join(d, 'claude'));
  const found = candidates.map(runnable).filter((f): f is string => f !== undefined);
  const file = found.find((f) => !repositories(env).some((d) => within(d, f)));
  if (file) return { file };
  if (found.length > 0) return { problem: `The claude program at ${found[0]} is inside the repository, where a pull request could replace it. Install it elsewhere: ${INSTALL}` };
  return { problem: chosen ? `FORGE_CLAUDE_BIN is ${chosen}, which is not a program that can be run.` : `The claude program is not installed. Install it with: ${INSTALL}` };
}
