import delivered from '../tour/delivered.webp';
import findings from '../tour/findings.webp';
import overview from '../tour/overview.webp';
import spend from '../tour/spend.webp';
import tools from '../tour/tools.webp';

export interface TourView {
  /** The page's name in the dashboard. */
  label: string;
  question: string;
  text: string;
  image: string;
  alt: string;
}

export const VIEWS: TourView[] = [
  {
    label: 'Overview',
    question: 'Is it working, and what needs a look?',
    text: 'This period against the one before, and a short list of what to look at: new critical findings, repeated failures, tools that often fail.',
    image: overview,
    alt: 'The Overview page: runs, cost and findings compared with the period before, a chart over time, and a list of what needs attention.',
  },
  {
    label: 'Findings',
    question: 'What did it find, and where?',
    text: 'Every finding by severity, rule and file. Open one for the code it quotes, how it was checked, and the suggested change.',
    image: findings,
    alt: 'The Findings page: counts by severity, the rules and files with the most findings, and a list of findings.',
  },
  {
    label: 'Delivered',
    question: 'What came out of it?',
    text: 'Commits, pull requests and issues day by day, with the run that made each one, who asked, and what it cost.',
    image: delivered,
    alt: 'The Delivered page: totals, a chart of commits, pull requests and issues over time, and a feed grouped by day.',
  },
  {
    label: 'Spend',
    question: 'Where does the money go?',
    text: 'By model, kind of work, repository, person or trigger, with how much prompt caching saved.',
    image: spend,
    alt: 'The Spend page: cost over time and tables that split it by model, work and repository.',
  },
  {
    label: 'Tools',
    question: 'What slows it down?',
    text: 'How often each tool is called, how often it fails and what it said, and how long it takes, typically and at its slowest.',
    image: tools,
    alt: 'The Tools page: calls over time by tool, the most frequent error messages, and a table of every tool with its failure rate and speed.',
  },
];
