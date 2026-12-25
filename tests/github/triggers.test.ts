import { promises as fs } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { workflowConfig } from '../../src/actionInputs.js';
import { mergeConfig } from '../../src/config.js';
import { handlerDeps } from '../../src/github/execute.js';
import { peopleSaid } from '../../src/github/flows/comments.js';
import type { HandlerDeps } from '../../src/github/handlers.js';
import { mayTrigger } from '../../src/github/permissions.js';
import { planWork } from '../../src/github/plan.js';
import type { OctokitLike } from '../../src/github/pr.js';

const repository = { owner: { login: 'o' }, name: 'r', default_branch: 'main' };
const plan = (event: string, payload: object, config: object) => planWork(event, { repository, ...payload }, mergeConfig(config), { surface: 'app', today: '2026-01-02' }).work;
const issue = { number: 5, title: 'bug', body: 'b' };

describe('assigning an issue', () => {
  const assign = (login: string, config: object) => plan('issues', { action: 'assigned', issue, assignee: { login } }, config).map((w) => w.name);
  it('starts a fix when it is assigned to the name in the settings', () => {
    expect(assign('Forge-Bot', { assignee_trigger: '@forge-bot' })).toEqual(['fix']);
  });
  it('does nothing for anybody else, without the setting, or with fixes off', () => {
    expect(assign('alice', { assignee_trigger: 'forge-bot' })).toEqual([]);
    expect(assign('forge-bot', {})).toEqual([]);
    expect(assign('forge-bot', { assignee_trigger: 'forge-bot', auto_fix: 'off' })).toEqual([]);
  });
});

describe('bots that may start work', () => {
  const octokit = (me = 'forge[bot]') =>
    ({
      rest: { repos: { async getCollaboratorPermissionLevel() { throw new Error('404'); } } },
      async graphql() { if (!me) throw new Error('403'); return { viewer: { login: me } }; },
    }) as unknown as OctokitLike;
  const may = (login: string, allowed: string[], me?: string) => mayTrigger(octokit(me), 'issue_comment', { repository, sender: { login } }, () => {}, allowed);

  it('are the ones named', async () => {
    expect(await may('dependabot[bot]', ['dependabot'])).toBe(true);
    expect(await may('dependabot[bot]', ['Dependabot[bot]'])).toBe(true);
    expect(await may('other[bot]', ['dependabot'])).toBe(false);
    expect(await may('dependabot[bot]', [])).toBe(false);
  });
  it('do not include a person with the same name', async () => {
    expect(await may('dependabot', ['dependabot'])).toBe(false);
  });
  it('do not include all of them at once', async () => {
    expect(await may('other[bot]', ['*'])).toBe(false);
  });
  it('never include Forge, which would answer itself', async () => {
    expect(await may('forge[bot]', ['forge'])).toBe(false);
    expect(await may('forge[bot]', ['forge'], '')).toBe(false);
  });
});

describe('the branches Forge makes', () => {
  it('come from the base branch in the settings', async () => {
    const seen: Array<string | undefined> = [];
    const deps = {
      log: () => {},
      branchPrefix: 'bot/',
      octokit: {
        rest: {
          pulls: { async list(p: { head: string }) { seen.push(p.head); return { data: [] }; } },
          issues: { async createComment() { return { data: { id: 1 } }; }, async listComments() { return { data: [] }; } },
        },
      },
      workspace: { async clone(from: { ref?: string }) { seen.push(from.ref); throw new Error('far enough'); } },
    } as unknown as HandlerDeps;
    const fix = plan('issues', { action: 'labeled', issue, label: { name: 'agent-fix' } }, { base_branch: 'develop' })[0]!;
    await expect(fix.run(deps)).rejects.toThrow('far enough');
    expect(seen).toEqual(['o:bot/issue-5', 'develop']);
  });
  it('have the prefix in the settings', () => {
    expect(handlerDeps({ octokit: {} as OctokitLike, client: {} as never, token: 't', log: () => {} }, mergeConfig({ branch_prefix: 'bot/' })).branchPrefix).toBe('bot/');
    const ci = (ref: string) => plan('check_suite', { action: 'completed', check_suite: { conclusion: 'failure', pull_requests: [{ number: 1, head: { ref, sha: 's' } }] } }, { branch_prefix: 'bot/' }).map((w) => w.name);
    expect(ci('bot/issue-5')).toEqual(['ci']);
    expect(ci('forge/issue-5')).toEqual(['steward:ci']);
  });
  it.each(['', '/', 'f', 'feature', '../x/', '-x/', 'a b/', 'x//', 'refs/heads/', `${'x'.repeat(60)}/`, 7])('are not named %j', (branch_prefix) => {
    expect(mergeConfig({ branch_prefix }).branchPrefix).toBe('forge/');
  });
  it.each(['', '-x', 'a..b', 'a b', 'x.lock', 7])('do not start from %j', (base_branch) => {
    expect(mergeConfig({ base_branch }).baseBranch).toBeUndefined();
  });
});

describe('whose comments the model reads', () => {
  const comments = ['alice', 'bob', 'helper[bot]', 'forge[bot]'].map((login) => ({ user: { login }, body: `from ${login}` }));
  const said = async (over: Partial<HandlerDeps>) => {
    const octokit = { rest: { issues: { async listComments() { return { data: comments }; } } }, async graphql() { return { viewer: { login: 'forge[bot]' } }; } } as unknown as OctokitLike;
    return (await peopleSaid({ octokit, log: () => {}, ...over } as HandlerDeps, { owner: 'o', repo: 'r', issueNumber: 1 })).map((c) => c.user);
  };
  it('is everybody but bots, unless the settings say', async () => {
    expect(await said({})).toEqual(['alice', 'bob']);
    expect(await said({ commentsFrom: { include: ['Alice', 'helper'], exclude: [] } })).toEqual(['alice', 'helper[bot]']);
    expect(await said({ commentsFrom: { include: [], exclude: ['bob'] } })).toEqual(['alice']);
    expect(await said({ commentsFrom: { include: ['bob'], exclude: ['bob'] } })).toEqual([]);
  });
  it('never includes Forge itself', async () => {
    expect(await said({ commentsFrom: { include: ['forge'], exclude: [] } })).toEqual([]);
  });
});

describe('the same settings in a workflow', () => {
  it('win over the repository, and leave the rest', () => {
    const config = workflowConfig(mergeConfig({ trigger_label: 'mine', base_branch: 'main', auto_fix: 'opened' }), {
      'INPUT_LABEL-TRIGGER': 'fix-me',
      'INPUT_ASSIGNEE-TRIGGER': 'forge-bot',
      'INPUT_BASE-BRANCH': 'develop',
      'INPUT_BRANCH-PREFIX': 'bot/',
      'INPUT_ALLOWED-BOTS': 'dependabot, renovate',
      'INPUT_INCLUDE-COMMENTS-BY-ACTOR': 'alice',
      'INPUT_EXCLUDE-COMMENTS-BY-ACTOR': 'bob,carol',
    });
    expect(config).toMatchObject({ triggerLabel: 'fix-me', assigneeTrigger: 'forge-bot', baseBranch: 'develop', branchPrefix: 'bot/', allowedBots: ['dependabot', 'renovate'], includeCommentsBy: ['alice'], excludeCommentsBy: ['bob', 'carol'], autoFix: 'opened' });
  });
  it('are all listed in action.yml, with the outputs', async () => {
    const action = await fs.readFile('action.yml', 'utf8');
    for (const name of ['label-trigger', 'assignee-trigger', 'base-branch', 'branch-prefix', 'allowed-bots', 'include-comments-by-actor', 'exclude-comments-by-actor', 'effort', 'claude-code-oauth-token', 'claude-code-version', 'result', 'findings', 'blocking', 'pull-request-url', 'report']) {
      expect(action).toContain(`\n  ${name}:\n`);
    }
  });
  it('change nothing when there are none', () => {
    const config = mergeConfig({ trigger_label: 'mine' });
    expect(workflowConfig(config, {})).toEqual(config);
  });
});
