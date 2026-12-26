import type { TocGroup } from '../../components/GuidePage';

/** The guide's contents, in the order the page shows them. */
export const TOC_GROUPS: TocGroup[] = [
  {
    heading: 'Start',
    items: [
      ['quickstart', 'Quick start'],
      ['action', 'GitHub Action'],
      ['install', 'Install as an App'],
      ['org', 'Whole-org setup'],
      ['providers', 'Providers'],
      ['claude-code', 'From Claude Code'],
      ['architecture', 'How it works'],
    ],
  },
  {
    heading: 'Review',
    items: [
      ['review', 'Review a PR'],
      ['proof', 'Findings with proof'],
      ['security', 'Security'],
      ['scanners', 'Scanners'],
      ['audit', 'Whole-repo audit'],
      ['approvals', 'Approvals & signing'],
    ],
  },
  {
    heading: 'Fix',
    items: [
      ['fix', 'Fix an issue'],
      ['ci', 'Auto-fix CI'],
      ['steward', 'Look after a PR'],
      ['mentions', '@mentions'],
      ['help', '/help'],
    ],
  },
  {
    heading: 'Automate',
    items: [
      ['routines', 'Routines'],
      ['history', 'Change history'],
    ],
  },
  {
    heading: 'Configure',
    items: [
      ['config', 'Configuration'],
      ['commands', 'Commands'],
      ['skills', 'Skills'],
      ['mcp', 'MCP tools'],
    ],
  },
  {
    heading: 'Run',
    items: [
      ['deploy', 'Hosting'],
      ['ghes', 'Enterprise Server'],
      ['dashboard', 'Dashboard'],
      ['cost', 'Cost control'],
      ['faq', 'FAQ'],
    ],
  },
];

export const TOC = TOC_GROUPS.flatMap((group) => group.items);
