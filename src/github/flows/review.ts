import { promises as fs } from 'node:fs';
import { resolveInside } from '../../agent/tools/jail.js';
import { inTestFile, mergeFindings, runScanners } from '../../scan/index.js';
import { alertsLeft } from '../alertsLeft.js';
import { fetchDependabotFindings } from '../dependabot.js';
import { renderReviewed, reviewParts, type Reviewed } from '../incremental.js';
import { fetchPrDiff } from '../prDiff.js';
import { changedFiles, parseDiffValidLines, renderIncomplete, scopeFindingsToDiff, type ReviewFinding } from '../review.js';
import { parseSarif } from '../sarif.js';
import { combineResults } from '../verify.js';
import { realWorkspace } from '../workspace.js';
import { withLock } from './agentRun.js';
import { settleApproval } from './approval.js';
import { previousReview, REVIEW_MARKER } from './comments.js';
import { DISPLAY, type HandlerDeps } from './deps.js';
import { allowRun, leftToSpend } from './limits.js';
import { liveComment } from './live.js';
import { proveFindings } from './prove.js';
import { runPasses } from './reviewPasses.js';
import { publishReview, reviewComment } from './reviewPublish.js';
import { reviewScope, withoutIgnored } from './reviewScope.js';
import { subscribe } from './subscription.js';

export interface ReviewArgs {
  owner: string;
  repo: string;
  pullNumber: number;
  securityOnly?: boolean;
  subscribe?: boolean;
  incremental?: boolean;
}

export type PullRequest = Awaited<ReturnType<HandlerDeps['octokit']['rest']['pulls']['get']>>['data'];

/** Review a PR: clone head → analyze diff → post a review with inline findings. */
export function handlePrReview(deps: HandlerDeps, args: ReviewArgs): Promise<void> {
  return withLock(`review:${args.owner}/${args.repo}#${args.pullNumber}`, deps.log, () => doPrReview(deps, args));
}

async function doPrReview(deps: HandlerDeps, args: ReviewArgs): Promise<void> {
  const { octokit } = deps;
  if (!(await allowRun(deps, args.owner, args.repo, args.pullNumber))) return;
  if (args.subscribe) await subscribe(deps, args);

  // One comment per pull request, rewritten in place: a push should not leave
  // another "reviewing this pull request" above the review that finished.
  const previous = await previousReview(octokit, args);
  // An approval answers for the whole pull request, so under a policy each push gets a whole review.
  const approving = deps.approvals !== undefined && deps.approvals.mode !== 'off';
  const last = args.incremental && !approving ? previous.reviewed : undefined;
  const target = { owner: args.owner, repo: args.repo };
  const body = reviewComment(deps, args.securityOnly);
  let ackId = previous.id;
  if (ackId === undefined) {
    ackId = (await octokit.rest.issues.createComment({ ...target, issue_number: args.pullNumber, body })).data.id;
  } else {
    await octokit.rest.issues.updateComment({ ...target, comment_id: ackId, body });
  }

  const live = deps.liveProgress ? liveComment(deps, { ...target, commentId: ackId }, (progress) => `${body}\n\n${progress}`) : undefined;
  try {
    await reviewInto(live ? { ...deps, live } : deps, args, ackId, last);
  } catch (err) {
    await live?.stop();
    // The error goes to the log. The comment only has to stop saying "reviewing".
    const outcome = `${renderIncomplete('an error stopped it, and the details are in the run log')}\n\n${renderReviewed(last)}`;
    await octokit.rest.issues
      .updateComment({ ...target, comment_id: ackId, body: reviewComment(deps, args.securityOnly, outcome) })
      .catch(() => deps.log('could not update the review comment after a failure'));
    throw err;
  }
}

async function reviewInto(deps: HandlerDeps, args: ReviewArgs, ackId: number, last: Reviewed | undefined): Promise<void> {
  const { octokit, token, log } = deps;
  const pr = (await octokit.rest.pulls.get({ owner: args.owner, repo: args.repo, pull_number: args.pullNumber })).data;
  const fullDiff = await fetchPrDiff(octokit, args);
  const kept = withoutIgnored(fullDiff, deps.ignorePaths ?? []);
  const scope = await reviewScope(deps, args, kept, pr.head.sha, last);
  const now: Reviewed = { sha: pr.head.sha, parts: reviewParts(kept) };
  const skip =
    fullDiff.trim() && !kept.trim()
      ? `➖ **${DISPLAY}** did not review this: every file it changes matches \`ignore_paths\` in \`.github/agent.yml\`.`
      : scope.only?.size === 0
        ? `✅ **${DISPLAY}** — nothing this pull request changes was touched since the last review ` +
          `(\`${last?.sha.slice(0, 7) ?? ''}\`), so that review stands. Comment \`/review\` for a full one.`
        : undefined;

  if (skip) {
    await octokit.rest.issues.updateComment({
      owner: args.owner,
      repo: args.repo,
      comment_id: ackId,
      body: `${REVIEW_MARKER}\n\n${skip}\n\n${renderReviewed(now)}`,
    });
    return;
  }

  const ws = await (deps.workspace ?? realWorkspace).clone(
    { owner: args.owner, repo: args.repo, ref: pr.base.ref, pull: args.pullNumber },
    token,
  );
  try {
    // Scan before the model, not after. The deterministic pass costs nothing, so a
    // review that stops early still carries what it found; and the model is told,
    // so it judges whether those are reachable instead of rediscovering them.
    const all = await runScanners(
      {
        cwd: ws.dir,
        only: new Set(parseDiffValidLines(scope.diff).keys()),
        base: pr.base.sha,
        ...(ws.remoteEnv ? { gitEnv: ws.remoteEnv } : {}),
      },
      deps.scanners,
    );
    // A suite has to contain what it detects, so a finding in a test file is not an
    // inline comment. The scan comment still reports it, at low severity.
    const scanned = all.filter((f) => !inTestFile(f));
    const inTestFiles = all.length - scanned.length;
    if (scanned.length) log(`scanners: ${scanned.length} finding(s) before the model ran`);
    if (inTestFiles) log(`scanners: ${inTestFiles} finding(s) in test files, reported but not commented on`);

    const passes = await runPasses(deps, args, pr, scope.diff, ws, scanned);
    // The prompt asks for changed files only; this guarantees it if the model wanders.
    const proofs = await proveFindings(deps, { args, pr, spent: passes.results }, scopeFindingsToDiff(passes.findings, scope.diff));
    for (const r of [...passes.results, ...proofs.results]) deps.run?.add(r);

    const findings = scopeFindingsToDiff(mergeFindings(proofs.findings, scanned), scope.diff);
    deps.run?.findings(findings);
    deps.run?.artifact('diff', scope.diff);
    findings.push(...(await dependabotOn(deps, args, scope.diff, ws.dir)), ...(await sarifFindings(deps, ws.dir)));

    await publishReview(deps, {
      args,
      ackId,
      head: pr.head,
      scope,
      now,
      ...(last ? { last } : {}),
      findings,
      passes,
      proofs,
      depth: deps.reviewDepth ?? 'standard',
      result: combineResults(passes.results),
      fromScanners: scanned.length,
      inTestFiles,
    });
    await settleApproval(deps, {
      at: args,
      pr,
      diff: fullDiff,
      whole: kept === fullDiff && !scope.only && !args.securityOnly,
      findings,
      ...(passes.incomplete ? { incomplete: passes.incomplete } : {}),
      leftUsd: leftToSpend(deps, [...passes.results, ...proofs.results]),
    });
  } finally {
    await ws.cleanup();
  }
}

/**
 * Dependabot alerts on a manifest this pull request touches and does not fix.
 * They describe the default branch, not this change, so they are pre-existing
 * and never block it.
 */
async function dependabotOn(deps: HandlerDeps, args: ReviewArgs, diff: string, dir: string): Promise<ReviewFinding[]> {
  const touched = new Set(changedFiles(diff));
  const alerts = await fetchDependabotFindings(deps.octokit, args.owner, args.repo, deps.log, (open) => alertsLeft(dir, touched, open, deps.log));
  return alerts.map((f) => ({ ...f, preExisting: true }));
}

/** Static-analysis findings (SARIF) the repository points at, e.g. from CodeQL. */
async function sarifFindings(deps: HandlerDeps, dir: string): Promise<ReviewFinding[]> {
  if (!deps.sarifPath) return [];
  try {
    const found = parseSarif(await fs.readFile(await resolveInside(dir, deps.sarifPath), 'utf8'));
    deps.log(`ingested ${found.length} SARIF finding(s) from ${deps.sarifPath}`);
    return found;
  } catch (err) {
    deps.log(`SARIF ingest skipped: ${err instanceof Error ? err.message : 'unknown'}`);
    return [];
  }
}
