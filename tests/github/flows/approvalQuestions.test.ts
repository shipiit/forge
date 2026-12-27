import { describe, expect, it } from 'vitest';
import { defaultConfig, mergeConfig } from '../../../src/config.js';
import { handlePrReview } from '../../../src/github/handlers.js';
import { pullRequest, say } from '../../helpers/pullRequest.js';

const ASKED = ['Does it change how prices are computed?', 'Does it remove a test?'];
const answers = (...a: string[]) => JSON.stringify(a.map((answer, id) => ({ id, answer, why: `because ${id}` })));
interface Check { name: string; conclusion: string; output: { title: string; summary: string } }
interface Setup { questions?: unknown; answer?: string | Error; approvals?: object; findings?: string; diff?: string }

async function review(s: Setup = {}) {
  const { approvals } = mergeConfig({ approvals: { mode: 'approve', questions: s.questions ?? ASKED, ...s.approvals } }, defaultConfig({}));
  const pr = pullRequest({
    viewer: 'shipit-forge[bot]',
    ...(s.diff ? { diff: s.diff } : {}),
    chat: (_n, req) => (req.system.includes('questions about a change') ? (s.answer instanceof Error ? s.answer : say(s.answer ?? answers('no', 'no'))) : say(req.system.includes('verifier') ? '[{"id":0,"verdict":"confirmed"}]' : (s.findings ?? '[]'))),
    deps: { approvals },
  });
  const { octokit } = pr.deps;
  const { get } = octokit.rest.pulls;
  octokit.rest.pulls.get = async (p) => ({ data: { ...(await get(p)).data, state: 'open', draft: false, user: { login: 'ana' } } });
  octokit.rest.repos.getCollaboratorPermissionLevel = async () => ({ data: { permission: 'write' } });
  const { request } = octokit;
  octokit.request = async (route, p) => {
    if (route.endsWith('/reviews')) return { data: [] };
    if (route.endsWith('/commits')) return { data: [{ author: { login: 'ana' }, commit: { author: { email: 'ana@x' } } }] };
    return request(route, p);
  };
  await handlePrReview(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1 });
  const check = (pr.seen.checks as unknown as Check[]).filter((c) => /approval/i.test(c.name)).at(-1);
  return { check, approved: pr.seen.reviews.some((r) => r.event === 'APPROVE'), asked: pr.seen.requests.filter((r) => r.system.includes('questions about a change')) };
}

describe('questions of your own, before a change goes in without a person', () => {
  it('lets it through when every answer is no', async () => {
    const t = await review();
    expect(t).toMatchObject({ approved: true, check: { conclusion: 'success' } });
    expect(t.asked).toHaveLength(1);
    expect(JSON.stringify(t.asked[0])).toContain('prices are computed');
    expect(t.asked[0]?.tools).toEqual([]);
  });

  it('asks for a person when one is yes, and says which and why', async () => {
    const t = await review({ answer: answers('yes', 'no') });
    expect(t).toMatchObject({ approved: false, check: { conclusion: 'action_required', output: { title: 'Needs a person' } } });
    expect(t.check?.output.summary).toMatch(/prices are computed.*because 0/s);
    expect(t.check?.output.summary).not.toContain('remove a test');
  });

  it.each<[string, string | Error]>([
    ['is unsure', answers('unsure', 'no')],
    ['answers only one', answers('no')],
    ['answers something else', answers('no', 'nope')],
    ['contradicts itself', JSON.stringify([{ id: 0, answer: 'no' }, { id: 0, answer: 'yes' }, { id: 1, answer: 'no' }])],
    ['does not answer in the format', 'All fine, approve it.'],
    ['fails', new Error('overloaded')],
  ])('asks for a person when the model %s', async (_why, answer) => {
    const t = await review({ answer });
    expect(t).toMatchObject({ approved: false, check: { conclusion: 'action_required' } });
  });

  it.each<[string, Setup]>([
    ['something else already speaks against it', { approvals: { max_lines: 1 } }],
    ['the rules ask for people anyway', { approvals: { rules: [{ paths: ['a.js'], people: 1 }] } }],
    ['there are no questions', { questions: [] }],
  ])('spends nothing when %s', async (_why, s) => {
    expect((await review(s)).asked).toEqual([]);
  });

  it.each<[string, unknown]>([['a number', 5], ['a list with something else in it', ['Is it risky?', 5]], ['a blank one', ['  ']], ['too many', Array.from({ length: 11 }, (_, i) => `Q${i}?`)], ['one that is too long', ['x'.repeat(501)]]])('asks for a person when the setting is %s', async (_why, questions) => {
    const t = await review({ questions });
    expect(t).toMatchObject({ approved: false, check: { conclusion: 'action_required' } });
    expect(t.check?.output.summary).toMatch(/approvals\.questions/);
    expect(t.asked).toEqual([]);
  });

  it('does not judge a change it cannot read whole', async () => {
    const t = await review({ diff: `diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-x=1\n+x="${'y'.repeat(70_000)}"\n` });
    expect(t).toMatchObject({ approved: false, check: { conclusion: 'action_required' } });
    expect(t.asked).toEqual([]);
  });
});
