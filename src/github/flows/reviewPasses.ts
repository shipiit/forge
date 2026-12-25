import { runAgent } from '../../agent/loop.js';
import { reviewSystemPrompt, verifySystemPrompt } from '../../agent/prompts.js';
import { reviewToolset } from '../../agent/tools/registry.js';
import { NO_CAP } from '../../util/budget.js';
import { buildReviewContent } from '../context.js';
import { composeReviewSystemPrompt, loadRepoInstructions, reviewRulePaths } from '../conventions.js';
import { checkQuotes } from '../proof.js';
import { changedFiles, type ReviewFinding } from '../review.js';
import { askForFindings, reviewPasses, splitSpend, type PassOutcome } from '../verify.js';
import { trustedView, type Workspace } from '../workspace.js';
import { pick, progress, prompt, trustedPaths, watch, withSkill } from './agentRun.js';
import { peopleSaid } from './comments.js';
import { scanSummary, seedChangedFiles } from './context.js';
import { MAX_VERIFY_DIFF, VERIFY_ITER, type HandlerDeps } from './deps.js';
import { teamFeedback } from './feedback.js';
import { limitsFor, turnsFor } from './limits.js';
import type { PullRequest, ReviewArgs } from './review.js';
import { withSecondOpinion, type CheckedBy } from './secondOpinion.js';

/** The model's half of a review: the finders, then the verifier. */
export async function runPasses(
  deps: HandlerDeps,
  args: ReviewArgs,
  pr: PullRequest,
  diff: string,
  ws: Workspace,
  scanned: ReviewFinding[],
): Promise<PassOutcome & { checkedBy: CheckedBy }> {
  const { octokit, token, log } = deps;
  const comments = await peopleSaid(deps, { ...args, issueNumber: args.pullNumber });
  const feedback = await teamFeedback(deps, args);
  const files = changedFiles(diff);
  // The rules a review follows come from the branch it merges into, never from
  // the change under review.
  const trusted = await trustedView(ws, pr.base.ref, [...trustedPaths(deps), ...reviewRulePaths(files)]);
  try {
    const instructions = await loadRepoInstructions(trusted.dir, files);
    if (instructions.found.length) log(`repo instructions (from ${pr.base.ref}): ${instructions.found.join(', ')}`);
    // Hand over the changed files whole, before the first turn. A diff shows three
    // lines of context, so any reviewer reads the files first; left to do that
    // itself the agent spends its opening turns on it and resends each one after.
    const seeded = await seedChangedFiles(ws.dir, diff, log);
    const initial = [
      ...(await buildReviewContent(
        { number: args.pullNumber, title: pr.title, body: pr.body },
        diff,
        comments,
        token,
        { securityOnly: args.securityOnly },
        log,
      )),
      ...(seeded ? [seeded] : []),
      ...(scanned.length ? [scanSummary(scanned)] : []),
      ...(feedback ? [{ type: 'text' as const, text: feedback }] : []),
    ];
    // REVIEW.md overrides the default guidance; FORGE.md is context whose
    // newly-introduced violations are nits.
    const system = await withSkill(
      deps,
      trusted.dir,
      prompt(deps, composeReviewSystemPrompt(reviewSystemPrompt({ securityOnly: args.securityOnly }), instructions)),
    );
    const depth = deps.reviewDepth ?? 'standard';
    const spend = splitSpend(depth, deps.spendCapPerRunUsd ?? NO_CAP);
    let checkedBy: CheckedBy = {};
    const outcome = await reviewPasses({
      depth,
      log,
      check: (found) => checkQuotes(ws.dir, found),
      find: (focus) =>
        runAgent({
          client: deps.client,
          system,
          initialContent: focus ? [...initial, { type: 'text', text: focus }] : initial,
          tools: pick(deps, reviewToolset()),
          limits: limitsFor(deps, turnsFor(deps), spend.finder),
          cwd: ws.dir,
          accept: askForFindings,
          onEvent: watch(deps, focus ? 'finder' : 'main', progress(log)),
        }),
      verify: async (candidates) => {
        const { result, by } = await withSecondOpinion(deps, (client) =>
          runAgent({
            client,
            system: prompt(deps, verifySystemPrompt()),
            initialContent: [
              { type: 'text', text: `The pull request diff:\n\n${diff.slice(0, MAX_VERIFY_DIFF)}\n\nCandidate findings:\n\n${candidates}` },
              ...(feedback ? [{ type: 'text' as const, text: feedback }] : []),
            ],
            tools: pick(deps, reviewToolset()),
            limits: limitsFor(deps, VERIFY_ITER, spend.verify),
            cwd: ws.dir,
            onEvent: watch(deps, 'verify', progress(log)),
          }),
        );
        checkedBy = by;
        return result;
      },
    });
    return { ...outcome, checkedBy };
  } finally {
    await trusted.cleanup();
  }
}
