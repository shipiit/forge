import { runAgent } from '../../agent/loop.js';
import { verifySystemPrompt } from '../../agent/prompts.js';
import { buildRepoMap } from '../../agent/repomap.js';
import { readInside } from '../../agent/tools/jail.js';
import { reviewToolset } from '../../agent/tools/registry.js';
import { loadAuditSlices } from '../../audit/override.js';
import { FALSE_POSITIVE_SHAPES, slicePrompt } from '../../audit/prompt.js';
import { askForReport, renderAuditNotes, renderCoverage } from '../../audit/report.js';
import { runAudit } from '../../audit/run.js';
import { applicableSlices } from '../../audit/select.js';
import { BUILT_IN_SLICES } from '../../audit/slices.js';
import { renderToolRuns, runExternalScanners } from '../../scan/external/index.js';
import { collectFiles, mergeFindings, runScanners } from '../../scan/index.js';
import { NO_CAP } from '../../util/budget.js';
import { fetchDependabotFindings } from '../dependabot.js';
import { renderAuditReport } from '../review.js';
import { combineResults } from '../verify.js';
import { realWorkspace } from '../workspace.js';
import { watch, progress, pick, prompt, withLock } from './agentRun.js';
import { scanSummary } from './context.js';
import { VERIFY_ITER, DISPLAY, type HandlerDeps } from './deps.js';
import { fileFindingIssues } from './findingIssues.js';
import { limitsFor, allowRun, turnsFor } from './limits.js';
import { costOfAll, withBudgetNotice } from './render.js';
import { renderCheckedBy, withSecondOpinion, type CheckedBy } from './secondOpinion.js';

/** A file's text for a quick look, or undefined. Large files are cut, not read whole. */
async function readCapped(dir: string, rel: string, max = 64 * 1024): Promise<string | undefined> {
  return (await readInside(dir, rel))?.slice(0, max);
}

export function handleAudit(
  deps: HandlerDeps,
  args: { owner: string; repo: string; issueNumber: number; ref: string; date?: string },
): Promise<void> {
  return withLock(`audit:${args.owner}/${args.repo}#${args.issueNumber}`, deps.log, () => doAudit(deps, args));
}

async function doAudit(
  deps: HandlerDeps,
  args: { owner: string; repo: string; issueNumber: number; ref: string; date?: string },
): Promise<void> {
  const { octokit, client, token, log } = deps;
  if (!(await allowRun(deps, args.owner, args.repo, args.issueNumber))) return;
  const ack = await octokit.rest.issues.createComment({
    owner: args.owner,
    repo: args.repo,
    issue_number: args.issueNumber,
    body: `🛡️ **${DISPLAY}** is running a full-repository security audit… I'll update this comment with the report.`,
  });
  const ws = await (deps.workspace ?? realWorkspace).clone({ owner: args.owner, repo: args.repo, ref: args.ref }, token);
  try {
    const repoMap = await buildRepoMap(ws.dir, { maxEntries: 800 });
    // Same order as a review: the free passes first, and every specialist is
    // told what they found so it spends its turns on reachability instead.
    const files = await collectFiles(ws.dir);
    const external = deps.externalScanners === false ? { findings: [], runs: [] } : await runExternalScanners(ws.dir, { log });
    const scannedRepo = mergeFindings([], [...(await runScanners({ cwd: ws.dir }, deps.scanners)), ...external.findings]);
    if (scannedRepo.length) log(`scanners: ${scannedRepo.length} finding(s) before the model ran`);

    const library = (deps.auditSkills ? await loadAuditSlices(octokit, deps.auditSkills, log) : undefined) ?? BUILT_IN_SLICES;
    const { run: slices, skipped } = await applicableSlices(library, files, (p) => readCapped(ws.dir, p));
    // The run's cap covers every specialist and the verifier together.
    const cap = deps.spendCapPerRunUsd ?? NO_CAP;
    const perSlice = (cap * 0.75) / Math.max(1, slices.length);
    const orientation = { type: 'text' as const, text: `${repoMap}\n\nAudit this whole repository for your slice. Follow untrusted input to dangerous sinks.` };
    let checkedBy: CheckedBy = {};
    const outcome = await runAudit({
      slices,
      log,
      find: (slice) =>
        runAgent({
          client,
          system: prompt(deps, slicePrompt(slice)),
          initialContent: scannedRepo.length ? [orientation, scanSummary(scannedRepo)] : [orientation],
          tools: pick(deps, reviewToolset()),
          limits: limitsFor(deps, Math.max(turnsFor(deps), 30), perSlice),
          cwd: ws.dir,
          accept: askForReport,
          onEvent: watch(deps, `slice:${slice.id}`, progress(log)),
        }),
      verify: async (candidates) => {
        const { result, by } = await withSecondOpinion(deps, (verifier) =>
          runAgent({
            client: verifier,
            system: prompt(deps, `${verifySystemPrompt()}\n\n${FALSE_POSITIVE_SHAPES}`),
            initialContent: [{ type: 'text', text: `Candidate findings from a whole-repository audit:\n\n${candidates}` }],
            tools: pick(deps, reviewToolset()),
            limits: limitsFor(deps, VERIFY_ITER * 2, cap * 0.25),
            cwd: ws.dir,
            onEvent: watch(deps, 'verify', progress(log)),
          }),
        );
        checkedBy = by;
        return result;
      },
    });
    for (const r of outcome.results) deps.run?.add(r);
    const result = combineResults(outcome.results);
    // An audit keeps its test-file findings, where a pull-request review drops
    // them. The asymmetry is deliberate: a review comments on a diff somebody
    // is about to merge, and nits about its own fixtures are noise there. An
    // audit is somebody asking what is in the repository — and a key committed
    // to a test file is one of the things they are asking about.
    const findings = mergeFindings(outcome.findings, scannedRepo);
    deps.run?.findings(findings);
    // Merge live Dependabot alerts (current CVEs from GitHub's Advisory Database).
    findings.push(...(await fetchDependabotFindings(octokit, args.owner, args.repo, log)));
    const issueNote = await fileFindingIssues(
      deps,
      { owner: args.owner, repo: args.repo, date: args.date ?? 'audit', ...(ack.data.html_url ? { sourceUrl: ack.data.html_url } : {}) },
      findings,
    );

    await octokit.rest.issues.updateComment({
      owner: args.owner,
      repo: args.repo,
      comment_id: ack.data.id,
      body:
        withBudgetNotice(
          result,
          client.model,
          [
            renderAuditReport(findings, DISPLAY, outcome.failed.length + outcome.unfinished.length),
            renderCoverage(outcome.coverage, outcome.ran),
            renderToolRuns(external.runs),
            renderAuditNotes(outcome, skipped) + renderCheckedBy(checkedBy),
          ].filter(Boolean).join('\n\n'),
        ) +
        issueNote +
        costOfAll(outcome.results, client.model, deps.showCost),
    });
  } finally {
    await ws.cleanup();
  }
}
