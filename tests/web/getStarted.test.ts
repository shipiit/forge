import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import { describe, expect, it, vi } from 'vitest';
import { defaultConfig, mergeConfig } from '../../src/config.js';
import { SKILL_DIRS } from '../../src/agent/skills.js';
import { PROJECT_CONTEXT_FILES, REVIEW_INSTRUCTIONS_FILE } from '../../src/github/conventions.js';
import { renderWorkflow, secretCommands } from '../../src/setup/workflow.js';
import { WAYS } from '../../web/src/sections/landing/lib/get-started.js';
import { MATCHES } from '../../web/src/sections/github/lib/from-claude.js';
import { TOC, TOC_GROUPS } from '../../web/src/sections/github/toc.js';

vi.mock('lucide-react', () => new Proxy({}, { has: (_t, name) => name !== 'then', get: (_t, name) => (name === 'then' ? undefined : () => null) }));

const root = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const anchors = TOC.map(([id]) => `/github#${id}`);
const way = (id: string) => WAYS.find((w) => w.id === id);

describe('the ways to start', () => {
  it('shows the workflow forge setup writes, and the secret it needs', () => {
    expect(way('action')?.code).toBe(renderWorkflow('claude-code'));
    for (const command of secretCommands('claude-code')) expect(way('action')?.steps.join('\n')).toContain(command);
  });

  it('runs only commands forge has', () => {
    const cli = read('src/cli.ts');
    const commands = WAYS.flatMap((w) => (w.lang === 'bash' ? [...w.code.matchAll(/^forge ([a-z]+)/gm)].map((m) => m[1]) : []));
    expect(commands).toEqual(expect.arrayContaining(['setup', 'doctor', 'fix', 'start']));
    for (const command of commands) expect(cli, command).toMatch(new RegExp(`command\\('${command}\\b`));
  });

  it('leads on to the guide', () => {
    for (const w of WAYS) expect(anchors, w.id).toContain(w.to);
  });
});

describe('coming from Claude Code', () => {
  it('leads to the section about each match', () => {
    for (const m of MATCHES) expect(anchors, m.claude).toContain(m.to);
  });

  it('names files and inputs that exist', () => {
    const forge = (claude: string) => MATCHES.find((m) => m.claude === claude)?.forge;
    expect(forge('REVIEW.md')).toBe(REVIEW_INSTRUCTIONS_FILE);
    expect(PROJECT_CONTEXT_FILES).toEqual(expect.arrayContaining(['AGENTS.md', 'FORGE.md']));
    expect(PROJECT_CONTEXT_FILES).not.toContain('CLAUDE.md');
    expect(SKILL_DIRS).toContain('.forge/skills');
    const inputs = Object.keys((yaml.load(read('action.yml')) as { inputs: object }).inputs);
    expect(inputs).toEqual(expect.arrayContaining(['claude-code-oauth-token', 'max-turns', 'allowed-tools']));
  });
});

describe('the contents of the guide', () => {
  it('are in the order of the page', () => {
    const page = read('web/src/pages/GitHubGuide.tsx');
    const shown = [...page.matchAll(/<(\w+Section) \/>/g)].map((m) => /id="([\w-]+)"/.exec(read(`web/src/sections/github/${m[1]}.tsx`))?.[1]);
    expect(shown).toEqual(TOC.map(([id]) => id));
  });

  it('are in groups with a name each', () => {
    expect(TOC_GROUPS.map((g) => g.heading)).toEqual(['Start', 'Review', 'Fix', 'Automate', 'Configure', 'Run']);
  });
});

describe('the settings the documentation shows', () => {
  const blocks = (text: string) => [...text.matchAll(/```yaml\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');
  const shown = (path: string) => /label="\.github\/agent\.yml[^"]*"\s+lang="yaml"\s+code=\{`([\s\S]*?)`\}/.exec(read(path))?.[1] ?? '';

  it.each([
    ['README', () => blocks(read('README.md')).find((b) => b.startsWith('steward_auto:')) ?? ''],
    ['the guide', () => shown('web/src/sections/github/StewardSection.tsx')],
  ])('start the steward by itself, in %s', (_where, text) => {
    expect(mergeConfig(yaml.load(text()), defaultConfig({})).stewardAuto).toEqual({ people: true, bots: ['dependabot', 'renovate'] });
  });

  it.each([
    ['README', () => blocks(read('README.md')).find((b) => b.startsWith('approvals:')) ?? ''],
    ['the guide', () => shown('web/src/sections/github/ApprovalsSection.tsx')],
  ])('ask for two people in a folder, in %s', (_where, text) => {
    const { approvals } = mergeConfig(yaml.load(text()), defaultConfig({}));
    expect(approvals.rules).toEqual([
      { paths: ['src/billing/**'], people: 2 },
      { paths: ['src/api/**'], maxLines: 50 },
    ]);
    expect(approvals.questions).toHaveLength(2);
  });

  it('are all readable in the full example', () => {
    const config = mergeConfig(yaml.load(shown('web/src/sections/github/ConfigSection.tsx')), defaultConfig({}));
    expect(config.stewardAuto.bots).toEqual(['dependabot']);
    expect(config.liveProgress).toBe(true);
    expect(config).toMatchObject({ stewardReviewers: ['coderabbitai'], spendCapPerPullUsd: 10, spendCapPerMonthUsd: 100 });
  });
});
