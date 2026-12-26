import type { Language } from '../../../components/highlight';

/** The three ways to run Forge. The workflow is the one `forge setup` writes, and a test holds it to that. */

export interface Way {
  id: string;
  label: string;
  title: string;
  /** Who it suits, in a line. */
  text: string;
  steps: string[];
  file: string;
  lang: Language;
  code: string;
  to: string;
  more: string;
}

const INSTALL = `git clone https://github.com/shipiit/forge.git && cd forge
npm install && npm run build && npm link`;

export const WAYS: Way[] = [
  {
    id: 'action',
    label: 'One repository',
    title: 'A GitHub Action, with no server',
    text: 'It runs in your own CI. This one uses your Claude subscription; an API key from any provider works the same way.',
    steps: [
      'Run claude setup-token in your terminal and approve it in the browser',
      'Store it: gh secret set CLAUDE_CODE_OAUTH_TOKEN',
      'Commit this file, then open a pull request',
    ],
    file: '.github/workflows/forge.yml',
    lang: 'yaml',
    code: `name: ShipIT Forge

on:
  issues:
    types: [opened, labeled]
  issue_comment:
    types: [created]
  pull_request:
    types: [opened, synchronize, ready_for_review, review_requested]
  pull_request_review_comment:
    types: [created]

permissions:
  contents: write        # push fix branches
  pull-requests: write   # open pull requests and review them
  issues: write          # answer in issues
  checks: write          # publish the review and scan results

jobs:
  forge:
    runs-on: ubuntu-latest
    steps:
      - uses: shipiit/forge@v2
        with:
          provider: claude-code
          claude-code-oauth-token: \${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
          claude-code-version: '2.1.354'
`,
    to: '/github#action',
    more: 'Every input',
  },
  {
    id: 'terminal',
    label: 'Your terminal',
    title: 'forge setup asks, then checks',
    text: 'It asks which model to use and where to run, and makes sure the model answers. What you type is not shown on screen.',
    steps: ['Install it once', 'Run forge setup and answer three questions', 'Run it on any repository you have on disk'],
    file: 'terminal',
    lang: 'bash',
    code: `${INSTALL}

forge setup                  # model, place, credentials, and a check
forge doctor                 # what is configured, and what is missing

cd ~/code/my-repo
forge fix --repo . --task "fix the failing login test"
`,
    to: '/github#quickstart',
    more: 'Quick start',
  },
  {
    id: 'org',
    label: 'A whole organization',
    title: 'A GitHub App, installed once',
    text: 'You host one server, and every repository you choose is covered. New ones too, with no file to commit.',
    steps: ['Run forge start for your organization', 'Its page creates the App with the settings filled in', 'Install it on all repositories'],
    file: 'terminal',
    lang: 'bash',
    code: `${INSTALL}

forge setup
forge start --org your-org   # the App and the dashboard, on localhost:3000
`,
    to: '/github#install',
    more: 'Install the App',
  },
];
