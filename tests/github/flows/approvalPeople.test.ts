import { describe, it, expect } from 'vitest';
import { mergeConfig } from '../../../src/config.js';
import { handlePrReview } from '../../../src/github/handlers.js';
import { planWork } from '../../../src/github/plan.js';
import { HEAD, pullRequest, say } from '../../helpers/pullRequest.js';

const BOT = 'shipit-forge[bot]';
const OLD = 'd'.repeat(40);
const problem = JSON.stringify([{ file: 'a.js', startLine: 1, endLine: 1, lens: 'quality', severity: 'low', category: 'c', title: 'BAD_LINE', body: 'b' }]);
const two = { rules: [{ paths: ['a.js'], people: 2 }] };

interface Review { id: number; state: string; commit_id: string; user: { login: string } }
interface Setup { approvals?: object; answer?: string; reviews?: Review[]; roles?: Record<string, string>; viewer?: string; author?: string; state?: string; refuseList?: boolean }
interface Check { name: string; head_sha: string; conclusion: string; output: { title: string; summary: string } }

let id = 0;
const by = (login: string, state = 'APPROVED', commit_id = HEAD): Review => ({ id: ++id, state, commit_id, user: { login } });

function setup(s: Setup = {}) {
  const config = mergeConfig({ approvals: { mode: 'check', ...s.approvals } });
  const pr = pullRequest({
    ...('viewer' in s ? { viewer: s.viewer } : { viewer: BOT }),
    chat: (_n, req) => say(req.system.includes('verifier') ? '[{"id":0,"verdict":"confirmed"}]' : (s.answer ?? '[]')),
    deps: { approvals: config.approvals },
  });
  const { octokit } = pr.deps;
  const reviews = [...(s.reviews ?? [])];
  const checks = (): Check[] => (pr.seen.checks as unknown as Check[]).filter((c) => /approval/i.test(c.name));
  const get = octokit.rest.pulls.get;
  octokit.rest.pulls.get = async (p) => ({ data: { ...(await get(p)).data, state: s.state ?? 'open', draft: false, user: { login: s.author ?? 'ana' } } });
  octokit.rest.repos.getCollaboratorPermissionLevel = async (p) => ({ data: { permission: s.roles?.[String(p.username)] ?? 'write' } });
  octokit.rest.checks.listForRef = async () => {
    if (s.refuseList) throw new Error('no');
    return { data: { check_runs: checks().map((c, i) => ({ id: i, name: c.name, conclusion: c.conclusion, output: c.output })).reverse() } };
  };
  const request = octokit.request;
  octokit.request = async (route, p) => {
    if (route.endsWith('/reviews')) return { data: reviews };
    if (route.endsWith('/commits')) return { data: [{ author: { login: 'ana' }, commit: { author: { email: 'ana@x' } } }] };
    return request(route, p);
  };
  const event = (action: string, review: Review) => ({
    action,
    repository: { name: 'r', owner: { login: 'o' }, default_branch: 'main' },
    pull_request: { number: 1, state: 'open' },
    review: { ...review, state: review.state.toLowerCase() },
  });
  const planned = (action: string, review: Review) =>
    planWork('pull_request_review', event(action, review), { ...config, steward: false }, { surface: 'app', today: 'd' }).work;
  return {
    ...pr,
    checks,
    planned,
    last: () => checks().at(-1),
    approvals: () => pr.seen.reviews.filter((r) => r.event === 'APPROVE'),
    finish: () => handlePrReview(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1 }),
    /** Somebody submits a review, or one of theirs is dismissed. */
    submit: async (review: Review, action = 'submitted') => {
      if (action === 'submitted') reviews.push(review);
      else for (const r of reviews) if (r.user.login === review.user.login) r.state = 'DISMISSED';
      for (const w of planned(action, review)) await w.run(pr.deps);
    },
  };
}

describe('the approval check when a person has looked', () => {
  it('goes green once somebody approves what Forge would not', async () => {
    const t = setup({ answer: problem });
    await t.finish();
    expect(t.last()).toMatchObject({ conclusion: 'action_required', head_sha: HEAD });
    await t.submit(by('bob'));
    expect(t.last()).toMatchObject({ conclusion: 'success', head_sha: HEAD });
    expect(t.last()?.output.summary).toContain('@bob');
  });

  it('counts an approval given before the review finished', async () => {
    const t = setup({ answer: problem, reviews: [by('bob')] });
    await t.finish();
    expect(t.last()?.conclusion).toBe('success');
    expect(t.last()?.output.summary, 'and still says what was found').toMatch(/1 open finding/);
  });

  it.each<[string, Review, Setup]>([
    ['is about an older commit', by('bob', 'APPROVED', OLD), {}],
    ['is by the author', by('ana'), {}],
    ['is by somebody who cannot push', by('eve'), { roles: { eve: 'read' } }],
    ['is by a bot', by('renovate[bot]'), {}],
    ['is by the account Forge runs as', by('rahul'), { viewer: 'rahul' }],
    ['is only a comment', by('bob', 'COMMENTED'), {}],
    ['cannot be told from its own', by('bob'), { viewer: undefined }],
  ])('does not count one that %s', async (_why, review, s) => {
    const t = setup({ answer: problem, ...s, reviews: [review] });
    await t.finish();
    expect(t.last()?.conclusion).toBe('action_required');
  });

  it('waits for as many people as the folder needs, and Forge is not one of them', async () => {
    const t = setup({ approvals: { mode: 'approve', ...two } });
    await t.finish();
    expect(t.approvals()).toHaveLength(0);
    expect(t.last()).toMatchObject({ conclusion: 'action_required', output: { title: 'Needs 2 people' } });
    await t.submit(by('bob'));
    expect(t.last()?.conclusion).toBe('action_required');
    await t.submit(by('bob'));
    expect(t.last()?.conclusion, 'the same person twice is one person').toBe('action_required');
    await t.submit(by('cy'));
    expect(t.last()?.conclusion).toBe('success');
  });

  it('goes back when the approval is taken away', async () => {
    const t = setup({ answer: problem });
    await t.finish();
    const bob = by('bob');
    await t.submit(bob);
    await t.submit(bob, 'dismissed');
    expect(t.last()?.conclusion).toBe('action_required');
  });

  it('stays green when Forge said yes by itself and a person takes theirs away', async () => {
    const bob = by('bob');
    const t = setup({ reviews: [bob] });
    await t.finish();
    await t.submit(bob, 'dismissed');
    expect(t.checks()).toHaveLength(1);
    expect(t.last()?.conclusion).toBe('success');
  });

  it('goes red when somebody asks for changes, and says who', async () => {
    const t = setup();
    await t.finish();
    expect(t.last()?.conclusion).toBe('success');
    await t.submit(by('bob', 'CHANGES_REQUESTED'));
    expect(t.last()).toMatchObject({ conclusion: 'action_required' });
    expect(t.last()?.output.summary).toMatch(/@bob asked for changes/);
    await t.submit(by('cy'));
    expect(t.last()?.conclusion, 'one yes does not cancel another person\'s no').toBe('action_required');
    await t.submit(by('bob'));
    expect(t.last()?.conclusion).toBe('success');
  });

  it('never approves over a person who asked for changes, even on an older commit', async () => {
    const t = setup({ approvals: { mode: 'approve' }, reviews: [by('bob', 'CHANGES_REQUESTED', OLD)] });
    await t.finish();
    expect(t.approvals()).toHaveLength(0);
    expect(t.last()?.conclusion).toBe('action_required');
  });

  it('says nothing about a closed pull request, or when it cannot read its own check', async () => {
    const closed = setup({ state: 'closed' });
    await closed.submit(by('bob'));
    expect(closed.checks()).toHaveLength(0);
    const blind = setup({ refuseList: true, approvals: two });
    await blind.submit(by('bob'));
    expect(blind.checks()).toHaveLength(0);
  });
});

describe('which reviews start it', () => {
  it('is one that can change the answer', () => {
    const t = setup();
    expect(t.planned('submitted', by('bob')).map((w) => [w.name, w.free, w.writes])).toEqual([['approval', true, false]]);
    expect(t.planned('dismissed', by('bob', 'DISMISSED'))).toHaveLength(1);
    expect(t.planned('submitted', by('bob', 'COMMENTED'))).toEqual([]);
    expect(t.planned('edited', by('bob'))).toEqual([]);
    expect(t.planned('submitted', by(BOT))).toEqual([]);
    expect(setup({ approvals: { mode: 'off' } }).planned('submitted', by('bob'))).toEqual([]);
  });
});
