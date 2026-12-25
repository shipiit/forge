/** The workflow `forge setup` writes, so a repository can run Forge with no server. */

/** Claude Code release this version of Forge was tried with. */
const CLAUDE_CODE_VERSION = '2.1.354';

interface Hosted {
  /** Lines under `with:`. */
  inputs: string[];
  /** Lines under `env:`. */
  env?: string[];
  secrets: string[];
  /** Repository variables, which are not secret. */
  variables?: string[];
}

const secret = (name: string): string => `\${{ secrets.${name} }}`;
const keyed = (input: string, name: string): Hosted => ({ inputs: [`${input}: ${secret(name)}`], secrets: [name] });

const HOSTED = {
  'claude-code': {
    inputs: [`claude-code-oauth-token: ${secret('CLAUDE_CODE_OAUTH_TOKEN')}`, `claude-code-version: '${CLAUDE_CODE_VERSION}'`],
    secrets: ['CLAUDE_CODE_OAUTH_TOKEN'],
  },
  anthropic: keyed('anthropic-api-key', 'ANTHROPIC_API_KEY'),
  openai: keyed('openai-api-key', 'OPENAI_API_KEY'),
  gemini: keyed('gemini-api-key', 'GEMINI_API_KEY'),
  vertex: {
    ...keyed('vertex-credentials-json', 'VERTEX_CREDENTIALS_JSON'),
    env: ['VERTEX_PROJECT: ${{ vars.VERTEX_PROJECT }}', 'VERTEX_LOCATION: us-central1'],
    variables: ['VERTEX_PROJECT'],
  },
  bedrock: {
    inputs: [],
    env: ['AWS_REGION: us-east-1', `AWS_ACCESS_KEY_ID: ${secret('AWS_ACCESS_KEY_ID')}`, `AWS_SECRET_ACCESS_KEY: ${secret('AWS_SECRET_ACCESS_KEY')}`],
    secrets: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'],
  },
} satisfies Record<string, Hosted>;

export type HostedProvider = keyof typeof HOSTED;
export const isHosted = (provider: string): provider is HostedProvider => provider in HOSTED;

/** What to type once, for the workflow to find its credentials. */
export function secretCommands(provider: HostedProvider): string[] {
  const { secrets, variables = [] }: Hosted = HOSTED[provider];
  return [...secrets.map((s) => `gh secret set ${s}`), ...variables.map((v) => `gh variable set ${v}`)];
}

export function renderWorkflow(provider: HostedProvider): string {
  const { inputs, env }: Hosted = HOSTED[provider];
  return `name: ShipIT Forge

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
${[`provider: ${provider}`, ...inputs].map((l) => `          ${l}`).join('\n')}
${env ? `        env:\n${env.map((l) => `          ${l}`).join('\n')}\n` : ''}`;
}
