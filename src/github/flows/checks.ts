import { runCommand } from '../../agent/tools/bash.js';
import { detectInstallCommand, detectTestCommand } from '../../agent/tools/tests.js';
import { ignoringLeftovers } from '../leftovers.js';
import type { HandlerDeps } from './deps.js';

const TIMEOUT_MS = 300_000;

/** Install dependencies once, best effort, so the tests can run in a fresh clone. */
export async function installDependencies(deps: HandlerDeps, cwd: string): Promise<void> {
  const command = await detectInstallCommand(cwd);
  if (!command) return;
  deps.log(`installing dependencies: ${command}`);
  await ignoringLeftovers(cwd, () =>
    runCommand(command, { cwd, supportsVision: deps.client.supportsVision }, { timeoutMs: TIMEOUT_MS, network: true }),
  );
}

export interface TestRun {
  /** Null when the project has no tests to run. */
  passed: boolean | null;
  output: string;
}

/** Run the project's own tests on what the agent left behind. */
export async function runProjectTests(deps: HandlerDeps, cwd: string): Promise<TestRun> {
  const command = await detectTestCommand(cwd, deps.testCommand);
  if (!command) return { passed: null, output: '' };
  deps.log(`running the tests: ${command}`);
  const out = await ignoringLeftovers(cwd, () =>
    runCommand(command, { cwd, supportsVision: deps.client.supportsVision }, { timeoutMs: TIMEOUT_MS }),
  );
  const output = out.map((p) => ('content' in p ? p.content : 'text' in p ? p.text : '')).join('\n');
  return { passed: output.startsWith('exit_code: 0\n'), output };
}
