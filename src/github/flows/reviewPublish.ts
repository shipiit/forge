import type { AgentResult } from '../../agent/loop.js';
import { SCANNERS } from '../../scan/index.js';
import { renderReviewAck, renderReviewDone } from '../../scan/report.js';
import { buildCheckRunRequest, REVIEW_CHECK } from '../checkrun.js';
import { resolveHost } from '../host.js';
import { renderReviewed, type Reviewed } from '../incremental.js';
import { buildReviewPayload, capNits, parseDiffLineText, parseDiffValidLines, renderIncomplete, type ReviewFinding } from '../review.js';
import { renderSkipped } from '../threads.js';
import { renderVerification, type PassOutcome, type ReviewDepth } from '../verify.js';
import { REVIEW_MARKER } from './comments.js';
import { DISPLAY, type HandlerDeps } from './deps.js';
import { renderProofs, type Proofs } from './prove.js';
import { costOfAll, withBudgetNotice } from './render.js';
import type { ReviewScope } from './reviewScope.js';
import { renderCheckedBy, type CheckedBy } from './secondOpinion.js';
import { reconcileThreads } from './threadSync.js';

export interface FinishedReview {
  args: { owner: string; repo: string; pullNumber: number; securityOnly?: boolean };
  ackId: number;
  head: { sha: string; ref: string };
  scope: ReviewScope;
  /** What this review covers, and what the last finished one did. */
  now: Reviewed;
  last?: Reviewed;
  findings: ReviewFinding[];
  passes: PassOutcome & { checkedBy: CheckedBy };
  proofs: Proofs;
  depth: ReviewDepth;
  /** Every agent run combined, for the cost footer. */
  result: AgentResult;
  fromScanners: number;
  inTestFiles: number;
}

/** The names of the scanners a review runs, for its comments. */
export function scannerNames(deps: HandlerDeps): string[] {
  return (deps.scanners ?? SCANNERS).map((s) => s.name);
}

/** Forge's comment on the pull request: what is about to run, or what ran. */
export function reviewComment(deps: HandlerDeps, securityOnly: boolean | undefined, outcome?: string): string {
  const ack = renderReviewAck(DISPLAY, scannerNames(deps), securityOnly, outcome !== undefined);
  // Appended, not replaced: what was looked for is worth keeping next to what it found.
  return outcome === undefined ? `${ack}\n\n${REVIEW_MARKER}` : `${REVIEW_MARKER}\n\n${ack}\n\n---\n\n${outcome}`;
}

/** Where GitHub put what was just posted, if it said so. */
function addressOf(posted: unknown): string | undefined {
  const data = typeof posted === 'object' && posted !== null && 'data' in posted ? posted.data : undefined;
  const url = typeof data === 'object' && data !== null && 'html_url' in data ? data.html_url : undefined;
  return typeof url === 'string' && url ? url : undefined;
}

/** Post a review: the check run, the inline comments, then the verdict in Forge's own comment. */
export async function publishReview(deps: HandlerDeps, r: FinishedReview): Promise<void> {
  const { octokit, client, log } = deps;
  const { args, findings, passes, scope } = r;
  const { incomplete } = passes;
  // The verdict goes into the comment that shows the progress, and has to be the last word in it.
  await deps.live?.stop();

  // The check run goes first because it is the durable record. GitHub rejects an
  // inline comment on any line outside the diff, and the findings survive here.
  try {
    await octokit.rest.checks.create?.({ ...buildCheckRunRequest(args.owner, args.repo, r.head.sha, findings, incomplete), external_id: `${REVIEW_CHECK}${args.pullNumber}` });
  } catch (err) {
    log(`check run not posted: ${err instanceof Error ? err.message : 'unknown'}`);
  }

  // Do not repeat what is already there, and resolve what is fixed. A review that
  // did not finish cannot say anything is fixed: it may not have got that far.
  const plan = await reconcileThreads(deps, args, findings, incomplete ? new Set() : scope.only);
  const { kept, dropped } = capNits(plan.toPost, deps.maxNits ?? 5);
  const payload = buildReviewPayload(kept, {
    displayName: DISPLAY,
    securityOnly: args.securityOnly,
    validLines: parseDiffValidLines(scope.diff),
    lineText: parseDiffLineText(scope.diff),
    droppedNits: dropped,
    // A finding outside the diff cannot be an inline comment, so it needs a link.
    repoUrl: `https://${resolveHost().host}/${args.owner}/${args.repo}`,
    ref: r.head.ref,
    incomplete,
    stillOpen: plan.stillOpen,
  });
  const url = addressOf(await octokit.rest.pulls.createReview({ owner: args.owner, repo: args.repo, pull_number: args.pullNumber, ...payload }));
  if (url) deps.run?.output('comment', { url, title: `Review of pull request #${args.pullNumber}` });

  const verdict =
    payload.event === 'REQUEST_CHANGES' ? '🔴 requested changes' : incomplete ? '⚠️ did not finish' : '💬 commented (no blocking issues)';
  const done = renderReviewDone({
    displayName: DISPLAY,
    verdict,
    total: findings.length,
    security: findings.filter((f) => f.lens === 'security').length,
    scanners: scannerNames(deps),
    fromScanners: r.fromScanners,
    inTestFiles: r.inTestFiles,
    includeCoverage: false,
  });
  const since = r.last?.sha.slice(0, 7) ?? '';
  const outcome =
    withBudgetNotice(
      r.result,
      client.model,
      (incomplete ? `${renderIncomplete(incomplete)}\n\n` : '') + done + renderSkipped(plan) + renderVerification(r.depth, passes, renderCheckedBy(passes.checkedBy)) + renderProofs(r.proofs),
    ) +
    costOfAll([...passes.results, ...r.proofs.results], client.model, deps.showCost) +
    (scope.only
      ? `\n\n<sub>Incremental: reviewed the ${scope.only.size} file(s) changed since \`${since}\`. Comment \`/review\` for a full review.</sub>`
      : '') +
    // The next push starts from the last commit a review finished on.
    `\n\n${renderReviewed(incomplete ? r.last : r.now)}`;
  await octokit.rest.issues.updateComment({
    owner: args.owner,
    repo: args.repo,
    comment_id: r.ackId,
    body: reviewComment(deps, args.securityOnly, outcome),
  });
}
