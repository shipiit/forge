import { describe, it, expect } from 'vitest';
import { handleSteward } from '../../../src/github/handlers.js';
import { stewardWanted } from '../../../src/github/flows/steward.js';
import { parseSteward, renderSteward, type StewardAuto, type StewardState, type StewardTask } from '../../../src/github/steward.js';
import { DIFF, HEAD, pullRequest, say, type World } from '../../helpers/pullRequest.js';

const BOT = 'shipit-forge[bot]';
const FROM = { ref: 'f', sha: HEAD, repo: { full_name: 'o/r' } };
const EVERYONE: StewardAuto = { people: true, bots: ['dependabot'] };
const opened: StewardTask = { kind: 'auto', pullNumber: 1 };
const failed: StewardTask = { kind: 'ci', pullNumber: 1, headBranch: 'f', headSha: HEAD };
const own = (state: Partial<StewardState>, login = BOT) => ({ id: 70, login, body: renderSteward({ on: true, pushes: 0, log: [], ...state }, 10) });

interface Setup { auto?: StewardAuto; pull?: object; role?: string; world?: Partial<World>; fail?: 'comments' | 'pull' | 'permission'; red?: boolean }

function setup(s: Setup = {}) {
  const pr = pullRequest({ viewer: BOT, chat: () => say('Fixed it.'), changed: DIFF, ...s.world, deps: { sleep: async () => {}, ...s.world?.deps } });
  const { octokit } = pr.deps;
  const broken = async (): Promise<never> => { throw new Error('GitHub is down'); };
  const get = octokit.rest.pulls.get;
  octokit.rest.pulls.get = async (p) => ({ data: { ...(await get(p)).data, state: 'open', draft: false, mergeable: true, user: { login: 'ann' }, head: FROM, ...s.pull } });
  octokit.rest.repos.getCollaboratorPermissionLevel = async () => ({ data: { permission: s.role ?? 'write' } });
  octokit.rest.repos.listCommits = async () => ({ data: [{ commit: { message: 'work' } }] });
  octokit.rest.checks.listForRef = async () => ({ data: { check_runs: s.red ? [{ id: 1, name: 'test', conclusion: 'failure' }] : [] } });
  // What Forge posts is there the next time it looks, as on GitHub.
  const list = octokit.rest.issues.listComments;
  octokit.rest.issues.listComments = async (p) => ({ data: [...(await list(p)).data, ...pr.seen.posted.map((body, i) => ({ id: 900 + i, body, user: { login: BOT } }))] });
  if (s.fail === 'comments') octokit.rest.issues.listComments = broken;
  if (s.fail === 'pull') octokit.rest.pulls.get = broken;
  if (s.fail === 'permission') octokit.rest.repos.getCollaboratorPermissionLevel = broken;
  const args = (task: StewardTask) => ({ owner: 'o', repo: 'r', mentionHandle: '@shipit-forge', auto: s.auto ?? EVERYONE, task });
  return {
    ...pr,
    wanted: (task: StewardTask) => stewardWanted(pr.deps, args(task)),
    run: (task: StewardTask) => handleSteward(pr.deps, args(task)),
    started: () => pr.seen.posted.filter((body) => parseSteward(body)?.on),
  };
}

describe('a steward that starts by itself', () => {
  it('looks after a colleague\'s pull request, and says why it is there', async () => {
    const t = setup();
    expect(await t.wanted(opened)).toBe(true);
    await t.run(opened);
    expect(t.started()).toHaveLength(1);
    expect(t.started()[0]).toMatch(/steward_auto/);
    expect(t.started()[0]).toContain('/steward stop');
    expect(t.seen.requests, 'nothing is wrong yet, so no model was called').toHaveLength(0);
  });

  it('fixes what already fails when it starts', async () => {
    const t = setup({ red: true });
    await t.run(opened);
    expect(t.seen.pushed).toEqual(['f']);
  });

  it('takes a listed bot\'s pull request once its checks fail', async () => {
    const t = setup({ red: true, pull: { user: { login: 'dependabot[bot]' } } });
    expect(await t.wanted(failed)).toBe(true);
    await t.run(failed);
    expect(t.started()).toHaveLength(1);
    expect(t.seen.pushed).toEqual(['f']);
  });

  it.each<[string, Setup]>([
    ['somebody stopped it', { world: { comments: [own({ on: false })] } }],
    ['it handed over to a person', { world: { comments: [own({ on: false, pushes: 10 })] } }],
    ['it is already there', { world: { comments: [own({ on: true, pushes: 3 })] } }],
    ['the pull request is closed', { pull: { state: 'closed' } }],
    ['it is a draft', { pull: { draft: true } }],
    ['it comes from a fork', { pull: { head: { ...FROM, repo: { full_name: 'eve/r' } } } }],
    ['its author cannot push', { role: 'read' }],
    ['its author is a bot nobody listed', { pull: { user: { login: 'renovate[bot]' } } }],
    ['its author is unknown', { pull: { user: null } }],
    ['only bots were asked for', { auto: { people: false, bots: ['dependabot'] } }],
    ['Forge itself opened it, even if listed', { auto: { people: true, bots: ['shipit-forge'] }, pull: { user: { login: BOT } } }],
    ['it cannot tell which comments are its own', { world: { viewer: undefined } }],
    ['the comments cannot be read', { fail: 'comments' }],
    ['the pull request cannot be read', { fail: 'pull' }],
    ['the author\'s access cannot be read', { fail: 'permission' }],
  ])('does not start when %s', async (_why, s) => {
    const t = setup({ ...s, red: true });
    expect(await t.wanted(opened)).toBe(false);
    await t.run(opened);
    expect(t.seen.posted).toHaveLength(0);
    expect(t.seen.edits).toHaveLength(0);
    expect(t.seen.pushed).toEqual([]);
  });

  it('is not fooled by somebody else\'s copy of its comment', async () => {
    const t = setup({ world: { comments: [own({ on: false }, 'eve')] } });
    expect(await t.wanted(opened)).toBe(true);
  });

  it('leaves a failing check alone where nobody asked for a steward', async () => {
    const t = setup({ red: true, auto: { people: false, bots: [] } });
    expect(await t.wanted(failed)).toBe(false);
    await t.run(failed);
    expect(t.seen.pushed).toEqual([]);
  });

  it('starts once when two events arrive together', async () => {
    const t = setup();
    await Promise.all([t.run(opened), t.run(opened)]);
    expect(t.started()).toHaveLength(1);
  });
});
