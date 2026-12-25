import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from 'probot';
import app from './app.js';
import { probotOptions } from './probotOptions.js';
import { checkProvider, chooseProvider } from './providers/index.js';

const isCreated = (env: NodeJS.ProcessEnv): boolean => Boolean(env.APP_ID && (env.PRIVATE_KEY || env.PRIVATE_KEY_PATH));

/** Probot fills in GitHub's form from `app.yml` in the current folder, which is rarely the one Forge is installed in. */
export async function placeManifest(dir = process.cwd(), env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (isCreated(env)) return;
  const manifest = await fs.readFile(new URL('../app.yml', import.meta.url));
  await fs.writeFile(path.join(dir, 'app.yml'), manifest, { flag: 'wx' }).catch((err: unknown) => {
    if (!(err instanceof Error && 'code' in err && err.code === 'EEXIST')) throw err;
  });
}

/** What someone starting Forge needs to know first: where it is, what answers, and what is still to do. */
export function beforeStart(env: NodeJS.ProcessEnv = process.env): string {
  const url = `http://localhost:${env.PORT || 3000}`;
  const { ok, label, problems } = checkProvider(chooseProvider(env.LLM_PROVIDER, env), env);
  const owner = env.GH_ORG ? ` for ${env.GH_ORG}` : '';
  return [
    '',
    `ShipIT Forge is starting on ${url}`,
    ok ? `  ✅ Model: ${label} (${chooseProvider(env.LLM_PROVIDER, env)})` : `  ⚠️  No model can answer yet, so only the security scans will run. ${problems.join(' ')} Run \`forge setup\`.`,
    ...(isCreated(env)
      ? ['  ✅ GitHub App: set up']
      : [
          `  ➡️  Open ${url} to create your GitHub App${owner}. Its settings are filled in for you.`,
          '     Then choose the repositories it may see, and run `forge start` again.',
          ...(owner ? [] : ['     For an organization, stop this and run `forge start --org <name>`.']),
        ]),
    '',
  ].join('\n');
}

/**
 * The GitHub App's webhook server. Probot reads APP_ID, PRIVATE_KEY and
 * WEBHOOK_SECRET from the environment or a .env file.
 */
export async function startServer(): Promise<void> {
  // On non-GCP hosts, accept the Vertex service-account JSON inline (a secret) and
  // materialize it to a file so Application Default Credentials can find it.
  const saJson = process.env.VERTEX_CREDENTIALS_JSON;
  if (saJson && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    const p = path.join(os.tmpdir(), 'forge-vertex-sa.json');
    await fs.writeFile(p, saJson, { mode: 0o600 });
    process.env.GOOGLE_APPLICATION_CREDENTIALS = p;
  }
  await run(app, probotOptions());
}
