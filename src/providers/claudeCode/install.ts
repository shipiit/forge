import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execa } from 'execa';

/**
 * Installs the Claude Code release a workflow names, where only this run sees it.
 *
 * The Action's image does not carry it: whoever uses their subscription is the
 * one who installs the program. The version must be exact, so that a later
 * release cannot start running with the token unnoticed.
 */
export async function installClaude(version: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`claude-code-version is "${version}". Give an exact version, such as 2.1.354.`);
  const prefix = await mkdtemp(path.join(os.tmpdir(), 'forge-claude-program-'));
  const passed = Object.fromEntries(['PATH', 'HOME', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS'].flatMap((n) => (env[n] ? [[n, env[n]]] : [])));
  const { exitCode, stderr } = await execa('npm', ['install', '--global', '--no-audit', '--no-fund', '--prefix', prefix, `@anthropic-ai/claude-code@${version}`], {
    env: passed,
    extendEnv: false,
    reject: false,
    timeout: 300_000,
  });
  if (exitCode !== 0) throw new Error(`Claude Code ${version} could not be installed: ${stderr.trim().slice(-500) || 'npm gave no reason'}`);
  return path.join(prefix, 'bin', 'claude');
}
