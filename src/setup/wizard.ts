import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ProviderId } from '../providers/types.js';
import { ensureGitignore, mergeEnv, writeSecureFile } from '../setup.js';
import { SERVICES, type Service } from './services.js';
import { tryProvider, type TryResult } from './tryOut.js';
import { isHosted, renderWorkflow, secretCommands, type HostedProvider } from './workflow.js';

export interface Terminal {
  say(text: string): void;
  ask(question: string, opts?: { hidden?: boolean }): Promise<string>;
  close(): void;
}

export interface SetupOptions {
  dir: string;
  terminal: Terminal;
  env?: NodeJS.ProcessEnv;
  tryOut?: (provider: ProviderId, env: NodeJS.ProcessEnv) => Promise<TryResult>;
}

const PLACES = ['On this machine, as a GitHub App for all your repositories, or from the command line', 'In GitHub Actions, for the repository in this folder'];

async function pick(terminal: Terminal, title: string, options: string[], names: string[] = []): Promise<number> {
  terminal.say(`\n${title}\n${options.map((o, i) => `  ${i + 1}) ${o}`).join('\n')}`);
  for (;;) {
    const typed = (await terminal.ask(`Number [1]: `)).trim().toLowerCase() || '1';
    const at = names.includes(typed) ? names.indexOf(typed) : Number(typed) - 1;
    if (Number.isInteger(at) && at >= 0 && at < options.length) return at;
    terminal.say(`Please type a number from 1 to ${options.length}.`);
  }
}

async function readOr(file: string, otherwise: string): Promise<string> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return otherwise;
  }
}

async function setUpActions({ dir, terminal }: SetupOptions, provider: HostedProvider): Promise<void> {
  const name = '.github/workflows/forge.yml';
  const file = path.join(dir, name);
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, renderWorkflow(provider), { flag: 'wx' });
    terminal.say(`\n✅ Wrote ${name}.`);
  } catch (err) {
    if (!(err instanceof Error && 'code' in err && err.code === 'EEXIST')) throw err;
    terminal.say(`\n${name} is already there, so it was left as it is. Rename it and run this again for a new one.`);
  }
  terminal.say(
    ['', 'Two steps are left:', '  1. Store the credentials. Each command asks for the value:', ...secretCommands(provider).map((c) => `       ${c}`), '  2. Commit the workflow and push it. Then open a pull request, or comment /review on one.', ''].join('\n'),
  );
}

async function setUpHere(o: Required<SetupOptions>, service: Service): Promise<void> {
  const { dir, terminal, env, tryOut } = o;
  const values = { LLM_PROVIDER: service.id, ...(await service.ask({ terminal, env, dir })) };
  const file = path.join(dir, '.env');
  await writeSecureFile(file, mergeEnv(await readOr(file, '# ShipIT Forge. Keep this file to yourself; git ignores it.\n'), values));
  await ensureGitignore(dir, ['.env', '.env.*', '.forge/']);
  terminal.say(`\nSaved in ${file}, readable only by you and ignored by git.`);

  terminal.say('Asking the model one short question to check that it works…');
  const { ok, detail } = await tryOut(service.id, { ...env, ...values });
  terminal.say(ok ? `✅ ${detail} answered. Forge is ready.` : `❌ ${detail}\n   What you typed is saved. Put this right, then run \`forge setup\` again.`);
  terminal.say(['', 'Next:', '  forge start    run the GitHub App and the dashboard; add --org <name> for an organization', '  forge fix --repo <path> --task "…"    try it on a folder', '  forge models   see every model you can use', ''].join('\n'));
}

/** `forge setup`: which model, where it runs, the credentials, and a check that it answers. */
export async function runSetup(options: SetupOptions): Promise<void> {
  const o: Required<SetupOptions> = { env: process.env, tryOut: tryProvider, ...options };
  const { terminal } = o;
  try {
    terminal.say('\n🔧 ShipIT Forge — setup');
    const service = SERVICES[await pick(terminal, 'Which model should do the work?', SERVICES.map((s) => s.label), SERVICES.map((s) => s.id))];
    if (!service) return;
    const inActions = (await pick(terminal, 'Where should Forge run?', PLACES)) === 1;
    if (inActions && isHosted(service.id)) return await setUpActions(o, service.id);
    if (inActions) terminal.say(`\n${service.label} runs on this machine, which GitHub Actions cannot reach. Setting it up here instead.`);
    await setUpHere(o, service);
  } finally {
    terminal.close();
  }
}
