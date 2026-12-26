/**
 * What Forge does beyond the review itself. Each `setting` is what goes in
 * `.github/agent.yml`; a test beside this file holds it to the config parser,
 * and each `to` to a section of the guide.
 */

export type PowerIcon = 'model' | 'proof' | 'approve' | 'sign' | 'plug' | 'signal';

export interface Power {
  id: string;
  icon: PowerIcon;
  title: string;
  text: string;
  /** When it works, so nobody mistakes an option for a default. */
  when: string;
  setting?: string;
  /** For the one that is started from outside rather than set. */
  command?: string;
  to: string;
}

export const POWERS: Power[] = [
  {
    id: 'verify',
    icon: 'model',
    title: 'A second opinion from another vendor',
    text: 'A model that made a mistake tends to agree with it when asked again. Let a different provider check what the first one found.',
    when: 'Off until you set it',
    setting: 'verify_provider: openai',
    to: '/github#proof',
  },
  {
    id: 'prove',
    icon: 'proof',
    title: 'Findings that come with a test',
    text: 'For serious findings Forge writes a small test and runs it in two clean checkouts. It says “reproduced” only when the test fails with the change and passes without it.',
    when: 'Off until you set it',
    setting: 'prove_findings: true',
    to: '/github#proof',
  },
  {
    id: 'approve',
    icon: 'approve',
    title: 'An approval policy you write',
    text: 'Small, low-risk changes from people who could push anyway can pass without a reader. Some folders can ask for two people, and you can add questions of your own. The check lists what is missing.',
    when: 'Off until you write one',
    setting: 'approvals:\n  mode: check      # or approve\n  rules:\n    - paths: [src/billing/**]\n      people: 2',
    to: '/github#approvals',
  },
  {
    id: 'sign',
    icon: 'sign',
    title: 'Commits GitHub shows as Verified',
    text: 'Pushes through GitHub’s API, which signs them, for repositories that require signatures. What GitHub stored is compared byte for byte before the branch moves.',
    when: 'Off until you set it',
    setting: 'signed_commits: true',
    to: '/github#approvals',
  },
  {
    id: 'mcp',
    icon: 'plug',
    title: 'Your tracker and docs, through MCP',
    text: 'Fixes and answers can read the ticket behind them. You define the servers and list their tools by name; a repository can only pick from that list.',
    when: 'Off until you define a server',
    setting: 'mcp: [linear]',
    to: '/github#mcp',
  },
  {
    id: 'dispatch',
    icon: 'signal',
    title: 'Started by your other systems',
    text: 'An alert, a deploy or a ticket starts a routine through GitHub’s own API. What it sends reaches the agent as data to read, never as instructions.',
    when: 'For routines that allow it',
    command: 'POST /repos/OWNER/REPO/dispatches\n{ "event_type": "forge-routine",\n  "client_payload": { "routine": "triage" } }',
    to: '/github#routines',
  },
];
