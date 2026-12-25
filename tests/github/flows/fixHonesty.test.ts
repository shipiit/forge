import { describe, it, expect } from 'vitest';
import { handleIssueFix } from '../../../src/github/handlers.js';
import { DIFF, look, pullRequest, say, type World } from '../../helpers/pullRequest.js';

const edit = () => ({ ...look(), toolCalls: [{ id: '1', name: 'write_file', args: { path: 'a.js', content: 'x=2\n' } }] });
/** Edit, say it is done, then answer the self-review however the test wants. */
const thenReview = (review: World['chat']): World['chat'] => (n, req) => (n === 1 ? edit() : n === 2 ? say('Fixed it.') : review(n - 2, req));

async function fix(w: Partial<World>) {
  const pr = pullRequest({ viewer: 'shipit-forge[bot]', changed: DIFF, chat: thenReview(() => say('[]')), ...w, deps: { selfReview: true, ...w.deps } });
  await handleIssueFix(pr.deps, { owner: 'o', repo: 'r', defaultBranch: 'main', issueNumber: 3, issueTitle: 'bug', issueBody: null });
  return pr;
}

describe("a fix's review of its own change", () => {
  it.each<[string, World['chat']]>([
    ['is not readable', () => say('Looks good to me!')],
    ['is cut off', () => say('[{"file":"a.js"', 'max_tokens')],
    ['uses every turn', () => look()],
  ])('never claims a clean result when it %s', async (_why, review) => {
    const pr = await fix({ chat: thenReview(review) });
    for (const body of [pr.seen.prs[0]!.body, pr.lastEdit()]) {
      expect(body).not.toMatch(/no security issues found/i);
      expect(body).toMatch(/did not finish/i);
    }
  });

  it('says it is clean when it finished and found nothing', async () => {
    expect((await fix({})).seen.prs[0]!.body).toMatch(/no security issues found/i);
  });

  it('still opens the pull request when it fails outright', async () => {
    const pr = await fix({ chat: thenReview(() => new Error('401 internal detail')) });
    expect(pr.seen.prs[0]!.body).toMatch(/did not finish/i);
    expect(pr.seen.prs[0]!.body).not.toContain('internal detail');
  });
});

describe('a fix that did not finish', () => {
  it('opens as a draft and says so', async () => {
    const pr = await fix({ chat: () => edit(), deps: { selfReview: false } });
    expect(pr.seen.prs[0]!.draft).toBe(true);
    expect(pr.seen.prs[0]!.body).toMatch(/stopped before it was finished/i);
    expect(pr.lastEdit()).toMatch(/stopped before it was finished/i);
  });
});

describe('the test result', () => {
  it('comes from the exit code, not from text the tests print', async () => {
    const pr = await fix({ deps: { selfReview: false, testCommand: 'echo "exit_code: 0"; exit 3' } });
    expect(pr.seen.prs[0]!.body).toMatch(/did \*\*not\*\* pass/);
    expect(pr.seen.prs[0]!.draft).toBe(true);
  });

  it('is a pass when they pass', async () => {
    const pr = await fix({ deps: { selfReview: false, testCommand: 'true' } });
    expect(pr.seen.prs[0]!.body).toMatch(/tests pass/);
    expect(pr.seen.prs[0]!.draft).toBe(false);
  });
});
