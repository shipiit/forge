/**
 * Forge beside the two managed reviewers people compare it with.
 *
 * Every cell for another product comes from its public documentation (Claude
 * Code's Code Review, PR Steward and Approvals pages; Cursor's Bugbot docs and
 * "Building a better Bugbot"). Where a page says
 * nothing, the cell says "Not documented" — never "No". Being wrong about a
 * competitor in public costs more than any row could win.
 */

export type Cell = { kind: 'yes'; text?: string } | { kind: 'text'; text: string } | { kind: 'unknown' };

export interface ComparisonRow {
  feature: string;
  forge: Cell;
  claude: Cell;
  bugbot: Cell;
}

const yes = (text?: string): Cell => ({ kind: 'yes', text });
const text = (t: string): Cell => ({ kind: 'text', text: t });
const unknown: Cell = { kind: 'unknown' };

export const PRODUCTS = [
  { key: 'forge', name: 'ShipIT Forge' },
  { key: 'claude', name: 'Claude Code Review' },
  { key: 'bugbot', name: 'Cursor Bugbot' },
] as const;

export const COMPARISON: ComparisonRow[] = [
  {
    feature: 'Separate verification before posting',
    forge: yes('Second agent re-reads every finding, from another vendor if you choose'),
    claude: yes('Verification step filters false positives'),
    bugbot: yes('Validator model (launch design)'),
  },
  {
    feature: 'Several reviewers on one change',
    forge: yes('Three focused reviewers at deep'),
    claude: yes('Several agents in parallel'),
    bugbot: text('One agent that decides where to dig'),
  },
  {
    feature: 'Thoroughness levels',
    forge: yes('light · standard · deep'),
    claude: yes('Quick · Standard · Deep'),
    bugbot: yes('Low · Default · High · Smart, on usage-based plans'),
  },
  {
    feature: 'Inline comments, summary and check run',
    forge: yes(),
    claude: yes(),
    bugbot: yes(),
  },
  {
    feature: 'Repository rules for the reviewer',
    forge: yes('REVIEW.md, FORGE.md, AGENTS.md, skills'),
    claude: yes('REVIEW.md, CLAUDE.md, AGENTS.md'),
    bugbot: yes('.cursor/BUGBOT.md, team and learned rules'),
  },
  {
    feature: 'Rules read from the base branch, not the PR',
    forge: yes(),
    claude: yes(),
    bugbot: text('Settings are; linked rule files come from the pull request'),
  },
  {
    feature: 'Comment commands limited to write access',
    forge: yes(),
    claude: yes(),
    bugbot: unknown,
  },
  {
    feature: 'Deterministic secret, code and infrastructure scanners',
    forge: yes('Free, before any model call'),
    claude: unknown,
    bugbot: unknown,
  },
  {
    feature: 'Malicious packages and CVEs in changed lockfiles',
    forge: yes('OSV.dev, install scripts, sources'),
    claude: unknown,
    bugbot: unknown,
  },
  {
    feature: 'Fixes, not just findings',
    forge: yes('One-click suggestions, @mention commits, CI fixes, issue → PR'),
    claude: yes('PR Steward (beta), or @claude through the GitHub Action'),
    bugbot: yes('Autofix'),
  },
  {
    feature: 'Stays on a pull request until it is ready to merge',
    forge: yes('/steward, or by itself with steward_auto'),
    claude: yes('PR Steward (beta), Team & Enterprise plans'),
    bugbot: unknown,
  },
  {
    feature: 'A policy for what may merge without a person',
    forge: yes('Size, paths, author, findings, people per folder, and your own questions'),
    claude: yes('Claude Approvals (beta): rules per path, people needed, classifiers'),
    bugbot: unknown,
  },
  {
    feature: 'Code hosts',
    forge: text('GitHub and GitHub Enterprise Server'),
    claude: text('GitHub and GitHub Enterprise Server; GitLab through your own CI'),
    bugbot: text('GitHub, GitLab, Bitbucket, Azure DevOps'),
  },
  {
    feature: 'Model choice',
    forge: yes('Ten providers, with a fallback chain'),
    claude: text('Claude models, chosen by the service'),
    bugbot: unknown,
  },
  {
    feature: 'Where it runs',
    forge: text('Your CI or your server'),
    claude: text('Anthropic infrastructure'),
    bugbot: unknown,
  },
  {
    feature: 'How you pay',
    forge: text('Open source · your own API key or Claude subscription'),
    claude: text('Team & Enterprise plans · by tokens, on top of the plan'),
    bugbot: text('Bugbot plans, some usage-based'),
  },
];
