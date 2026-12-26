/** What somebody who uses Claude Code on GitHub finds here, and what they do not. */

export interface Match {
  claude: string;
  forge: string;
  note: string;
  to: string;
}

export const MATCHES: Match[] = [
  { claude: 'REVIEW.md', forge: 'REVIEW.md', note: 'The same file, read from the branch the pull request merges into. One in a folder covers that folder.', to: '/github#review' },
  { claude: 'CLAUDE.md', forge: 'AGENTS.md or FORGE.md', note: 'Forge does not read CLAUDE.md. Put rules both should follow in AGENTS.md.', to: '/github#config' },
  { claude: '@claude', forge: '@shipit-forge', note: 'Choose another name with trigger_phrase.', to: '/github#mentions' },
  { claude: 'CLAUDE_CODE_OAUTH_TOKEN', forge: 'claude-code-oauth-token', note: 'The same token from claude setup-token, for your own repositories. Nine other providers work too.', to: '/github#providers' },
  { claude: 'claude_args', forge: 'max-turns', note: 'Inputs of their own: max-turns, allowed-tools and disallowed-tools.', to: '/github#action' },
  { claude: 'PR Steward', forge: '/steward', note: 'By comment, or by itself with steward_auto. It never merges or approves.', to: '/github#steward' },
  { claude: 'Claude Approvals', forge: 'approvals', note: 'Limits for the whole change, rules for some folders with the people they need, and questions you write for the model.', to: '/github#approvals' },
  { claude: 'Skills', forge: '.forge/skills/*.md', note: 'Each lists the tools it may use, and gets no others.', to: '/github#skills' },
  { claude: 'Routines', forge: 'routines', note: 'On a schedule, by /run, on repository events, or from another system.', to: '/github#routines' },
  { claude: 'Claude Security', forge: '/audit', note: 'Specialist agents and six outside scanners. It reports and can open issues; it does not write the patches.', to: '/github#audit' },
];

export const NOT_YET: Array<{ t: string; d: string }> = [
  { t: 'Hooks and plugins', d: 'Only skills and MCP servers extend it.' },
  { t: 'Sign-in without a stored key', d: 'The Action takes a key or token from your secrets, not GitHub’s short-lived identity.' },
  { t: 'Tests from your own history', d: 'forge eval runs cases you write. It does not collect them from past bugs.' },
  { t: 'Patches from an audit', d: 'An audit can open issues. Label one agent-fix and Forge writes the fix.' },
  { t: 'A hosted service', d: 'You run it: in your CI, on your machine or on your server.' },
  { t: 'Other code hosts', d: 'GitHub and GitHub Enterprise Server only.' },
];
