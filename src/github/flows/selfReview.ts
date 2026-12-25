import { runAgent } from '../../agent/loop.js';
import { reviewSystemPrompt } from '../../agent/prompts.js';
import { reviewToolset } from '../../agent/tools/registry.js';
import type { Usage } from '../../providers/types.js';
import { readFindings } from '../readFindings.js';
import type { ReviewFinding } from '../review.js';
import { askForFindings, whyIncomplete } from '../verify.js';
import { pick, progress, prompt, watch } from './agentRun.js';
import type { HandlerDeps } from './deps.js';
import { limitsFor } from './limits.js';

export interface SelfReview {
  /** The section for the pull request body. */
  note: string;
  /** Whether it found something that should keep the pull request a draft. */
  blocks: boolean;
  usage?: Usage;
}

const line = (f: ReviewFinding): string =>
  `- **${f.severity.toUpperCase()}** \`${f.file}:${f.endLine}\` — **${f.title}**${f.body ? `: ${f.body}` : ''}`;

function section(findings: ReviewFinding[], incomplete: string | undefined): string {
  const part = (lens: ReviewFinding['lens'], clean: string): string => {
    const found = findings.filter((f) => f.lens === lens);
    if (found.length) return `\n${found.map(line).join('\n')}`;
    return incomplete ? '➖ no verdict.' : `✅ ${clean}`;
  };
  return (
    `\n\n## 🛡️ Automated review (security + code)\n` +
    (incomplete ? `⚠️ **This check did not finish:** ${incomplete}.\n\n` : '') +
    `**Security checks:** ${part('security', 'no security issues found.')}\n\n` +
    `**Code review:** ${part('quality', 'no code-quality issues found.')}`
  );
}

/**
 * The agent critiques its own diff before the pull request opens. The fix is
 * already made, so a review that fails is reported and does not lose it.
 */
export async function selfReview(deps: HandlerDeps, cwd: string, issueTitle: string, diff: string): Promise<SelfReview> {
  try {
    const res = await runAgent({
      client: deps.client,
      system: prompt(deps, reviewSystemPrompt()),
      initialContent: [
        {
          type: 'text',
          text: `Review your own change before it becomes a PR. Be strict about correctness and regressions.\n\nIssue: ${issueTitle}\n\nDiff:\n\`\`\`diff\n${diff}\n\`\`\``,
        },
      ],
      tools: pick(deps, reviewToolset()),
      limits: limitsFor(deps),
      cwd,
      accept: askForFindings,
      onEvent: watch(deps, 'self_review', progress(deps.log)),
    });
    deps.run?.add(res);
    const { findings } = readFindings(res.finalText);
    return {
      note: section(findings, whyIncomplete(res)),
      blocks: findings.some((f) => f.severity === 'critical' || f.severity === 'high'),
      usage: res.usage,
    };
  } catch (err) {
    deps.log(`self-review failed: ${err instanceof Error ? err.message : 'unknown'}`);
    return { note: section([], 'an error stopped it'), blocks: false };
  }
}
