#!/usr/bin/env node
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppAuth } from '@octokit/auth-app';
import { Octokit } from '@octokit/rest';
import { actionInput, readActionInputs, workflowConfig } from './actionInputs.js';
import { reportingRecorder, reportOutcome } from './actionReport.js';
import { closeToOthers, describeSandbox, detectBackend, sandboxMode } from './agent/sandbox.js';
import { defaultConfig, type ForgeConfig } from './config.js';
import { execute, handlerDeps, scopedToken } from './github/execute.js';
import { octokitOptions } from './github/host.js';
import { botsThatMayStart, mayTrigger } from './github/permissions.js';
import { planWork } from './github/plan.js';
import type { OctokitLike } from './github/pr.js';
import { loadRepoConfig } from './github/repoConfig.js';
import { installClaude } from './providers/claudeCode/install.js';
import { chooseProvider, createLLMClientOrStub } from './providers/index.js';
import { createRecorder } from './usage/index.js';
import { redactSecrets } from './util/resilience.js';

const log = (msg: string) => console.log(redactSecrets(msg));

/** Mints a token for this repository: read-only, or able to push. */
type Mint = (writes: boolean) => Promise<string>;

/**
 * Acts as the GitHub App whose credentials the workflow gave, with the App's own
 * identity and permissions. Without them, or when they do not work, the
 * workflow's token does everything.
 */
async function tokenSource(owner: string, repo: string, workflowToken: string): Promise<Mint> {
  const appId = process.env.APP_ID || actionInput('app-id');
  const privateKey = (process.env.PRIVATE_KEY || actionInput('private-key') || '').replace(/\\n/g, '\n');
  if (!appId || !privateKey) return async () => workflowToken;
  try {
    const app = new Octokit({ authStrategy: createAppAuth, auth: { appId, privateKey }, ...octokitOptions() });
    const { data } = await app.rest.apps.getRepoInstallation({ owner, repo });
    const mint: Mint = (writes) => scopedToken((o) => app.auth({ ...o, installationId: data.id }), repo, writes, log);
    await mint(true);
    return mint;
  } catch (err) {
    log(`App auth unavailable (${err instanceof Error ? err.message : 'unknown'}); using the workflow token.`);
    return async () => workflowToken;
  }
}

/** Settings a workflow may change for its own runs; anything it leaves out stays the repository's. */
function applyWorkflowSettings(config: ForgeConfig): void {
  if (offSwitch(actionInput('secret-scan'))) config.secretScan = false;
  if (offSwitch(actionInput('code-scan'))) config.codeScan = false;
  if (offSwitch(actionInput('dep-scan'))) config.depScan = false;
  if (offSwitch(actionInput('external-scanners'))) config.externalScanners = false;
  const auditSkills = actionInput('audit-skills');
  if (auditSkills) config.auditSkills = auditSkills;
  const depth = actionInput('review-depth');
  if (depth === 'light' || depth === 'standard' || depth === 'deep') config.reviewDepth = depth;
  config.verifyProvider = actionInput('verify-provider')?.toLowerCase() ?? config.verifyProvider;
  config.verifyModel = actionInput('verify-model') ?? config.verifyModel;
  const prove = actionInput('prove-findings');
  if (prove) config.proveFindings = !offSwitch(prove);
  const signed = actionInput('signed-commits');
  if (signed) config.signedCommits = !offSwitch(signed);
  const blockOn = actionInput('scan-block-on');
  if (blockOn && ['critical', 'high', 'medium', 'low', 'info', 'none'].includes(blockOn)) {
    config.scanBlockOn = blockOn as typeof config.scanBlockOn;
  }
}

/**
 * GitHub Action entry point. Each org adds a workflow that runs this with their
 * OWN provider key in repo secrets — no central server, per-org credentials and
 * compute. Reads the event from the Actions runtime, plans it the way the App
 * does, and does the work.
 */
async function main(): Promise<void> {
  const token = process.env.GITHUB_TOKEN || actionInput('github-token');
  const eventName = process.env.GITHUB_EVENT_NAME;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!token) throw new Error('GITHUB_TOKEN is required (pass `github-token` input or env).');
  if (!eventName || !eventPath) throw new Error('Not running in a GitHub Actions event context.');
  const payload = JSON.parse(await fs.readFile(eventPath, 'utf8'));
  const [owner, repo] = (process.env.GITHUB_REPOSITORY || '/').split('/');
  if (!owner || !repo) throw new Error('GITHUB_REPOSITORY is not set.');

  // If a Vertex service-account JSON is provided inline (secret), materialize it.
  const saJson = process.env.VERTEX_CREDENTIALS_JSON || actionInput('vertex-credentials-json');
  if (saJson && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    const p = path.join(os.tmpdir(), 'forge-vertex-sa.json');
    await fs.writeFile(p, saJson, { mode: 0o600 });
    process.env.GOOGLE_APPLICATION_CREDENTIALS = p;
  }

  const inputs = readActionInputs();
  const provider = chooseProvider(process.env.LLM_PROVIDER || inputs.provider);
  const mint = await tokenSource(owner, repo, token);
  // baseUrl is set only on GitHub Enterprise Server; empty on github.com.
  const octokit = new Octokit({ auth: await mint(true), ...octokitOptions() }) as unknown as OctokitLike;

  // The App gets this from Probot; the Action has to fetch it.
  const config = workflowConfig(await loadRepoConfig(octokit, owner, repo, log).catch(() => defaultConfig()));
  if (inputs.model) config.model = inputs.model;
  applyWorkflowSettings(config);

  const { work, reason } = planWork(eventName, payload, config, {
    surface: 'action',
    today: new Date().toISOString().slice(0, 10),
    inputs,
    // A schedule runs on the default branch, and its payload may not name the repository.
    repository: { owner, repo, defaultBranch: process.env.GITHUB_REF_NAME || 'main' },
  });
  if (work.length === 0) {
    log(`ShipIT Forge: nothing to do (${reason}).`);
    await reportOutcome([], { showCost: false });
    return;
  }
  // A comment or an issue can come from anyone who can see the repository.
  if (!(await mayTrigger(octokit, eventName, payload, log, botsThatMayStart(eventName, config)))) {
    await reportOutcome([], { showCost: false });
    return;
  }

  log(`ShipIT Forge: ${work.map((w) => w.name).join(', ')} for ${owner}/${repo} (provider: ${provider}).`);
  const backend = await detectBackend();
  log(`sandbox: ${describeSandbox(sandboxMode(), backend)}`);
  if (backend === 'setuid') await closeToOthers([process.env.GITHUB_WORKSPACE, process.env.HOME]);
  if (provider === 'claude-code' && inputs.claudeCodeVersion && !process.env.FORGE_CLAUDE_BIN) {
    process.env.FORGE_CLAUDE_BIN = await installClaude(inputs.claudeCodeVersion);
    log(`Claude Code ${inputs.claudeCodeVersion} installed for this run.`);
  }
  const actor: unknown = payload?.sender?.login;
  const report = reportingRecorder(createRecorder());
  await execute(work, {
    recorder: report.recorder,
    surface: 'action',
    trigger: eventName,
    ...(typeof actor === 'string' ? { actor } : {}),
    ...(inputs.skillName ? { skill: inputs.skillName } : {}),
    log,
    depsFor: async (w) =>
      handlerDeps({ octokit, client: createLLMClientOrStub({ provider, model: config.model }, log), token: await mint(w.writes), log }, config, inputs),
  }).finally(() => reportOutcome(report.runs, { showCost: config.showCost }));
  log('ShipIT Forge: done.');
}

/** A workflow input that means "no". Anything else, including empty, is yes. */
function offSwitch(value: string | undefined): boolean {
  return value !== undefined && ['0', 'false', 'no', 'off'].includes(value.trim().toLowerCase());
}

main().catch((err) => {
  console.error(`ShipIT Forge action failed: ${redactSecrets((err as Error).message)}`);
  process.exit(1);
});
