import type { ServerResponse } from 'node:http';
import type { Context, Probot } from 'probot';
import { describeSandbox, detectBackend, sandboxMode } from './agent/sandbox.js';
import { defaultConfig, mergeConfig, type ForgeConfig } from './config.js';
import { execute, handlerDeps, scopedToken } from './github/execute.js';
import { botsThatMayStart, mayTrigger } from './github/permissions.js';
import { planWork } from './github/plan.js';
import type { OctokitLike } from './github/pr.js';
import { chooseProvider, createLLMClientOrStub } from './providers/index.js';
import type { ProviderId } from './providers/types.js';
import { mountDashboard, type RouterLike } from './usage/serve.js';
import { redactSecrets } from './util/resilience.js';

// Read env lazily: .env is loaded by Probot AFTER this module is imported, so
// module-level reads would miss it.
const provider = (): ProviderId => chooseProvider(process.env.LLM_PROVIDER);

/** Every event that can start work. What each one starts is decided in `github/plan.ts`. */
export const EVENTS = [
  'issues',
  'issue_comment',
  'pull_request',
  'pull_request_review',
  'pull_request_review_comment',
  'check_run',
  'check_suite',
  'workflow_run',
  'push',
  'release',
  'repository_dispatch',
] as const;

/** Load per-repo config from .github/agent.yml, merged over env-seeded defaults. */
async function loadConfig(context: Context): Promise<ForgeConfig> {
  try {
    return mergeConfig(await context.config('agent.yml'));
  } catch {
    return defaultConfig();
  }
}

async function onEvent(context: Context): Promise<void> {
  const config = await loadConfig(context);
  const { work } = planWork(context.name, context.payload, config, { surface: 'app', today: new Date().toISOString().slice(0, 10) });
  if (work.length === 0) return;

  const log = (msg: string) => context.log.info(redactSecrets(msg));
  const octokit = context.octokit as unknown as OctokitLike;
  if (!(await mayTrigger(octokit, context.name, context.payload, log, botsThatMayStart(context.name, config)))) return;

  const { payload } = context;
  const action = 'action' in payload && typeof payload.action === 'string' ? `.${payload.action}` : '';
  const actor = 'sender' in payload ? payload.sender?.login : undefined;
  await execute(work, {
    surface: 'app',
    trigger: `${context.name}${action}`,
    ...(actor ? { actor } : {}),
    log,
    depsFor: async (w) =>
      handlerDeps(
        {
          octokit,
          client: createLLMClientOrStub({ provider: provider(), model: config.model }, log),
          token: await scopedToken((o) => context.octokit.auth(o), w.repo, w.writes, log),
          log,
        },
        config,
      ),
  });
}

export default function app(probot: Probot, options: { getRouter?: (path?: string) => RouterLike } = {}): void {
  // A health check that answers 200. The webhook path only accepts POSTs and
  // "/" is a 404, so a platform probing either marks the service unhealthy and
  // restarts it in a loop — which looks exactly like a crash and is not one.
  // Deliberately says nothing: it is reachable by anyone who can reach the
  // webhook, which is the whole internet.
  try {
    options.getRouter?.('/')?.get?.('/health', (_req, res: ServerResponse) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  } catch {
    /* an older router shape is not a reason to fail startup */
  }

  // The usage dashboard, on the server that is already running. Gated on
  // FORGE_DASHBOARD_TOKEN and mounted only when recording is on.
  mountDashboard(options.getRouter, process.env, (msg) => probot.log.info(msg));

  void detectBackend().then((backend) => probot.log.info(`sandbox: ${describeSandbox(sandboxMode(), backend)}`));

  probot.on([...EVENTS], (context) => onEvent(context as Context));
}
