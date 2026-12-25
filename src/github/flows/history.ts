import { promises as fs } from 'node:fs';
import path from 'node:path';
import { runAgent } from '../../agent/loop.js';
import { historySystemPrompt } from '../../agent/prompts.js';
import { resolveInside } from '../../agent/tools/jail.js';
import { reviewToolset } from '../../agent/tools/registry.js';
import {
  alreadyRecorded,
  insertHistoryEntry,
  parseHistoryPayload,
  renderHistoryEntry,
  renderHistoryFile,
  historyFilename,
  type HistoryEntry,
} from '../history.js';
import { DEFAULT_BRANCH_PREFIX } from '../names.js';
import { openPullRequest } from '../pr.js';
import { fetchPrDiff } from '../prDiff.js';
import { realWorkspace } from '../workspace.js';
import { watch, progress, pick, prompt, withLock } from './agentRun.js';
import type { HandlerDeps } from './deps.js';
import { limitsFor, turnsFor } from './limits.js';
import { costFooter } from './render.js';

/**
 * Change-history document: analyze ONE merged change and append an entry.
 *
 * Deliberately scoped to that change's diff — the agent is never asked to
 * summarize the repository. The result goes out as a PR, never a direct push to
 * the default branch.
 */
export function handleHistory(
  deps: HandlerDeps,
  args: { owner: string; repo: string; defaultBranch: string; pullNumber?: number; ref: string; title: string; date: string },
): Promise<void> {
  const key = args.pullNumber ? `pr-${args.pullNumber}` : args.ref;
  return withLock(`history:${args.owner}/${args.repo}#${key}`, deps.log, () => doHistory(deps, args));
}

async function doHistory(
  deps: HandlerDeps,
  args: { owner: string; repo: string; defaultBranch: string; pullNumber?: number; ref: string; title: string; date: string },
): Promise<void> {
  const { octokit, client, token, log } = deps;
  const wsOps = deps.workspace ?? realWorkspace;
  const historyPath = deps.historyPath ?? 'docs/CHANGE-HISTORY.md';
  const perCommit = deps.historyMode === 'per_commit';

  // The diff of THIS change only — a PR's diff, or the pushed commit range.
  let diff = '';
  let sha: string | undefined;
  if (args.pullNumber) {
    diff = await fetchPrDiff(octokit, { owner: args.owner, repo: args.repo, pullNumber: args.pullNumber });
  } else {
    try {
      const res = await octokit.request('GET /repos/{owner}/{repo}/commits/{ref}', {
        owner: args.owner,
        repo: args.repo,
        ref: args.ref,
        headers: { accept: 'application/vnd.github.v3.diff' },
      });
      diff = String(res.data ?? '');
      sha = args.ref;
    } catch (err) {
      log(`history: could not fetch commit diff: ${(err as Error).message}`);
      return;
    }
  }
  if (!diff.trim()) {
    log('history: empty diff, nothing to record.');
    return;
  }

  const ws = await wsOps.clone({ owner: args.owner, repo: args.repo, ref: args.defaultBranch }, token);
  try {
    // In single-document mode we read the running file to append to it and to
    // detect a replay. Per-commit mode writes a new file, so there is nothing
    // to read — the filename itself carries the identity.
    const existing = perCommit ? '' : await fs.readFile(await resolveInside(ws.dir, historyPath), 'utf8').catch(() => '');
    const stub: HistoryEntry = {
      date: args.date,
      title: args.title,
      summary: '',
      areas: [],
      ...(args.pullNumber ? { pullNumber: args.pullNumber } : {}),
      ...(sha ? { sha } : {}),
    };
    const perCommitFile = perCommit ? path.join(historyPath, historyFilename(stub)) : '';
    if (perCommit) {
      // A file that already exists means this change was recorded on an earlier
      // delivery of the same event.
      const exists = await fs
        .access(await resolveInside(ws.dir, perCommitFile))
        .then(() => true)
        .catch(() => false);
      if (exists) {
        log(`history: ${perCommitFile} already exists; skipping.`);
        return;
      }
    } else if (alreadyRecorded(existing, stub)) {
      log('history: this change is already recorded; skipping.');
      return;
    }

    const result = await runAgent({
      client,
      system: prompt(deps, historySystemPrompt()),
      initialContent: [
        {
          type: 'text',
          text:
            `Change: ${args.title}\n\n` +
            `Describe ONLY the change in this diff.\n\n\`\`\`diff\n${diff.slice(0, 120_000)}\n\`\`\``,
        },
      ],
      tools: pick(deps, reviewToolset()),
      limits: limitsFor(deps, Math.min(turnsFor(deps), 12)),
      cwd: ws.dir,
      onEvent: watch(deps, 'main', progress(log)),
    });
    deps.run?.add(result);

    const payload = parseHistoryPayload(result.finalText);
    if (!payload) {
      log('history: model did not return a usable entry; skipping.');
      return;
    }

    const entry: HistoryEntry = { ...stub, ...payload };
    const target = perCommit ? perCommitFile : historyPath;
    const contents = perCommit
      ? renderHistoryFile(entry)
      : insertHistoryEntry(existing, renderHistoryEntry(entry));

    const branch = `${deps.branchPrefix ?? DEFAULT_BRANCH_PREFIX}history-${args.pullNumber ?? (sha ?? 'update').slice(0, 7)}`;
    await wsOps.createBranch(ws, branch);
    const file = await resolveInside(ws.dir, target);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, contents, 'utf8');

    const committed = await wsOps.commitAll(ws, `docs: record "${args.title}" in the change history`.slice(0, 200));
    if (committed) deps.run?.output('commit', { title: `docs: record "${args.title}" in the change history`.slice(0, 200) });
    if (!committed) {
      log('history: nothing to commit.');
      return;
    }
    await wsOps.pushBranch(ws, branch);
    const pr = await openPullRequest(octokit, {
      owner: args.owner,
      repo: args.repo,
      title: `docs: change history — ${args.title}`.slice(0, 250),
      body:
        `Records ${args.pullNumber ? `#${args.pullNumber}` : `\`${(sha ?? '').slice(0, 7)}\``} in \`${historyPath}\`.\n\n` +
        `Written from that change's diff only.\n\n---\n\n${renderHistoryEntry(entry)}` +
        costFooter(result.usage, client.model, deps.showCost),
      head: branch,
      base: args.defaultBranch,
    });
    log(`history: opened ${pr.url}`);
  } finally {
    await ws.cleanup();
  }
}
