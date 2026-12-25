import { describe, it, expect } from 'vitest';
import { mergeConfig } from '../../../src/config.js';
import { handlePrReview, type HandlerDeps } from '../../../src/github/handlers.js';
import { planWork } from '../../../src/github/plan.js';
import { reviewedMarker } from '../../../src/github/incremental.js';
import { HEAD, pullRequest, say, type World } from '../../helpers/pullRequest.js';

const BOT = 'shipit-forge[bot]';
const OLD = 'd'.repeat(40);
const problem = JSON.stringify([{ file: 'a.js', startLine: 1, endLine: 1, lens: 'quality', severity: 'low', category: 'c', title: 't', body: 'b' }]);
interface Past { id: number; state: string; commit_id: string; user: { login: string } }
interface Setup { mode?: 'off' | 'check' | 'approve'; answer?: string; past?: Past[]; heads?: string[]; role?: string; author?: string; commits?: unknown[]; refuse?: boolean; world?: Partial<World>; deps?: Partial<HandlerDeps> }

function setup(s: Setup = {}) {
  const pr = pullRequest({
    viewer: BOT,
    chat: (_n, req) => say(req.system.includes('verifier') ? '[{"id":0,"verdict":"confirmed"}]' : (s.answer ?? '[]')),
    ...s.world,
    deps: { approvals: mergeConfig({ approvals: { mode: s.mode ?? 'approve' } }).approvals, ...(s.mode === 'off' ? { approvals: undefined } : {}), ...s.deps },
  });
  const { octokit } = pr.deps;
  const reviews: Past[] = [...(s.past ?? [])];
  const dismissed: number[] = [];
  let asked = 0;
  const get = octokit.rest.pulls.get;
  octokit.rest.pulls.get = async (p) => {
    const { data } = await get(p);
    const sha = s.heads?.[Math.min(asked++, s.heads.length - 1)] ?? HEAD;
    return { data: { ...data, state: 'open', draft: false, user: { login: s.author ?? 'ana' }, head: { ...data.head, sha } } };
  };
  octokit.rest.repos.getCollaboratorPermissionLevel = async () => ({ data: { permission: s.role ?? 'write' } });
  const createReview = octokit.rest.pulls.createReview;
  octokit.rest.pulls.createReview = async (p) => {
    if (p.event === 'APPROVE') {
      if (s.refuse) throw new Error('GitHub Actions is not permitted to approve pull requests.');
      reviews.push({ id: 77, state: 'APPROVED', commit_id: String(p.commit_id), user: { login: BOT } });
    }
    return createReview(p);
  };
  const request = octokit.request;
  octokit.request = async (route, p) => {
    if (route.endsWith('/dismissals')) {
      dismissed.push(Number(p.review_id));
      return { data: {} };
    }
    if (route.endsWith('/reviews')) return { data: reviews };
    if (route.endsWith('/commits')) return { data: s.commits ?? [{ author: { login: 'ana' }, commit: { author: { email: 'ana@x' } } }] };
    return request(route, p);
  };
  const approved = () => pr.seen.reviews.filter((r) => r.event === 'APPROVE');
  const check = () => pr.seen.checks.map((c) => c as unknown as { name: string; conclusion: string; output: { summary: string } }).find((c) => /approval/i.test(c.name));
  return { ...pr, dismissed, approved, check, review: (extra = {}) => handlePrReview(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1, ...extra }) };
}

describe('approving after a review', () => {
  it('does nothing unless the repository asked for it', async () => {
    const pr = setup({ mode: 'off' });
    await pr.review();
    expect([pr.approved().length, pr.check()]).toEqual([0, undefined]);
  });

  it('only reports by default', async () => {
    const pr = setup({ mode: 'check' });
    await pr.review();
    expect(pr.approved()).toHaveLength(0);
    expect(pr.check()?.conclusion).toBe('success');
  });

  it('approves the commit it read', async () => {
    const pr = setup();
    await pr.review();
    expect(pr.approved()).toEqual([expect.objectContaining({ commit_id: HEAD })]);
    expect(pr.dismissed).toEqual([]);
  });

  it('does not approve the same commit twice', async () => {
    const pr = setup({ past: [{ id: 5, state: 'APPROVED', commit_id: HEAD, user: { login: BOT } }] });
    await pr.review();
    expect(pr.approved()).toHaveLength(0);
    expect(pr.dismissed).toEqual([]);
  });

  it.each<[string, Setup]>([
    ['there is a finding', { answer: problem }],
    ['the author cannot push', { role: 'read' }],
    ['a bot opened it', { author: 'renovate[bot]' }],
    ['Forge pushed to it', { commits: [{ author: { login: BOT }, commit: { author: { email: 'x' } } }] }],
    ['Forge committed to it with git', { commits: [{ author: null, commit: { author: { email: 'forge@users.noreply.github.com' } } }] }],
    ['it has more commits than were checked', { commits: Array.from({ length: 100 }, () => ({ author: { login: 'ana' }, commit: {} })) }],
    ['some files were ignored', { deps: { ignorePaths: ['b.js'] }, world: { diff: 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n+x\ndiff --git a/b.js b/b.js\n--- a/b.js\n+++ b/b.js\n@@ -1 +1 @@\n+x\n' } }],
    ['somebody pushed during the review', { heads: [HEAD, OLD] }],
  ])('leaves it to a person when %s, and takes back an earlier approval', async (_why, s) => {
    const pr = setup({ ...s, past: [{ id: 5, state: 'APPROVED', commit_id: OLD, user: { login: BOT } }, { id: 6, state: 'APPROVED', commit_id: OLD, user: { login: 'ana' } }] });
    await pr.review();
    expect(pr.approved()).toHaveLength(0);
    expect(pr.dismissed, 'its own approval, never a person\'s').toEqual([5]);
    expect(pr.check()?.conclusion).toBe('action_required');
  });

  it('takes its approval back when a push lands at the same moment', async () => {
    const pr = setup({ heads: [HEAD, HEAD, OLD] });
    await pr.review();
    expect(pr.dismissed).toEqual([77]);
  });

  it('is not approved by a review of security alone', async () => {
    const pr = setup();
    await pr.review({ securityOnly: true });
    expect(pr.approved()).toHaveLength(0);
  });

  it.each([
    ['is reviewed from the list of files when GitHub refuses the diff', '@@ -1 +1 @@\n-y=1\n+y=2', 1],
    ['is reviewed but not approved when a file came without its changes', undefined, 0],
  ])('%s', async (_name, patch, approvals) => {
    const pr = setup();
    const { octokit } = pr.deps;
    const request = octokit.request;
    octokit.request = async (route, p) => {
      if (route.endsWith('/{pull_number}')) throw Object.assign(new Error('too_large'), { status: 406 });
      return request(route, p);
    };
    octokit.rest.pulls.listFiles = async () => ({ data: [] });
    const files: unknown[] = [
      { filename: 'a.js', status: 'modified', changes: 2, patch: '@@ -1 +1 @@\n-x=1\n+x=2' },
      { filename: 'b.js', status: 'modified', changes: 2, ...(patch ? { patch } : {}) },
    ];
    octokit.paginate = async <T>(route: unknown, p: Record<string, unknown>) => {
      if (route === octokit.rest.pulls.listFiles) return files as T[];
      return (await (typeof route === 'function' ? route(p) : request(String(route), p))).data as T[];
    };
    await pr.review();
    expect(pr.seen.requests.length).toBeGreaterThan(0);
    expect(JSON.stringify(pr.seen.requests)).toContain('+++ b/b.js');
    expect(pr.approved()).toHaveLength(approvals);
  });

  it('reads all of it again after a push, not only what moved', async () => {
    const pr = setup({ world: { comments: [{ id: 5, login: BOT, body: `<!-- forge-review -->\n\n${reviewedMarker(OLD)}` }], compare: { status: 'ahead', files: [] } } });
    await pr.review({ incremental: true });
    expect(pr.seen.requests.length).toBeGreaterThan(0);
    expect(pr.approved()).toHaveLength(1);
  });

  it('says so when GitHub does not let it approve', async () => {
    const pr = setup({ refuse: true });
    await pr.review();
    expect(pr.check()?.output.summary).toMatch(/could not approve/i);
    expect(pr.check()?.output.summary).not.toMatch(/not permitted/);
  });
});

describe('an approval after a push', () => {
  const event = (action: string, extra = {}) => ({ action, repository: { name: 'r', owner: { login: 'o' }, default_branch: 'main' }, pull_request: { number: 1, head: { ref: 'f', repo: { full_name: 'o/r' } }, base: { ref: 'main' } }, ...extra });
  const planned = (mode: string, payload: object, more = {}) =>
    planWork('pull_request', payload, mergeConfig({ approvals: { mode }, review_behavior: 'manual', auto_review: 'off', ...more }), { surface: 'app', today: '2026-01-01' }).work.filter((w) => w.name === 'approval');

  it('is withdrawn even where a push starts no review', async () => {
    const [work] = planned('approve', event('synchronize'));
    const pr = setup({ past: [{ id: 5, state: 'APPROVED', commit_id: OLD, user: { login: BOT } }] });
    expect(await work?.wanted?.(pr.deps)).toBe(true);
    await work?.run(pr.deps);
    expect(pr.dismissed).toEqual([5]);
  });

  it('is withdrawn when the pull request is pointed at another branch, though no commit changed', async () => {
    const [work] = planned('approve', event('edited', { changes: { base: { ref: { from: 'dev' } } } }));
    const pr = setup({ past: [{ id: 5, state: 'APPROVED', commit_id: HEAD, user: { login: BOT } }] });
    await work?.run(pr.deps);
    expect(pr.dismissed).toEqual([5]);
  });

  it('starts nothing when there is none', async () => {
    const [work] = planned('approve', event('synchronize'));
    expect(await work?.wanted?.(setup().deps)).toBe(false);
    expect(planned('check', event('synchronize'))).toEqual([]);
    expect(planned('approve', event('opened'))).toEqual([]);
    expect(planned('approve', event('edited', { changes: { title: {} } }))).toEqual([]);
  });
});
