import { describe, it, expect } from 'vitest';
import { handleMention, handlePrFollowup } from '../../../src/github/handlers.js';
import { DIFF, look, pullRequest, say, type World } from '../../helpers/pullRequest.js';

const BOT = 'shipit-forge[bot]';
const inline = [
  { id: 50, user: { login: BOT }, body: 'SQL injection here <!-- forge-f: aaaaaaaaaaaa -->', path: 'a.js', line: 1, diff_hunk: '@@ -1 +1 @@\n+HUNK_TEXT' },
  { id: 51, in_reply_to_id: 50, user: { login: 'ann' }, body: 'use the helper in db.js' },
  { id: 60, user: { login: 'bob' }, body: 'OTHER_THREAD', path: 'b.js', line: 9 },
];
async function follow(w: Partial<World> = {}, commentId?: number) {
  const pr = pullRequest({ viewer: BOT, chat: () => say('Done: used the helper.'), files: { 'a.js': 'x=2\n', 'AGENTS.md': 'HOUSE_RULE' }, ...w });
  const get = pr.deps.octokit.rest.pulls.get;
  pr.deps.octokit.rest.pulls.get = async (p) => {
    const res = await get(p);
    return { data: { ...res.data, title: 'PR_TITLE', body: 'PR_BODY' } };
  };
  await handlePrFollowup(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1, question: 'please fix this', ...(commentId ? { commentId } : {}) });
  return { ...pr, prompt: JSON.stringify(pr.seen.requests[0]) };
}

describe('a request on a pull request', () => {
  it('comes with the pull request, its diff, the discussion and the house rules', async () => {
    const t = await follow({ comments: [{ id: 1, login: 'ann', body: 'EARLIER_REMARK' }] });
    for (const text of ['PR_TITLE', 'PR_BODY', '+x=2', 'EARLIER_REMARK', 'HOUSE_RULE', 'please fix this']) expect(t.prompt).toContain(text);
  });

  it('knows which lines a review thread is about, and what was said in it', async () => {
    const t = await follow({ inline }, 50);
    for (const text of ['a.js:1', 'HUNK_TEXT', 'SQL injection here', 'use the helper in db.js']) expect(t.prompt).toContain(text);
    expect(t.prompt).not.toContain('OTHER_THREAD');
    expect(t.prompt).not.toContain('forge-f:');
  });

  it('is answered in the thread it was asked in', async () => {
    const t = await follow({ inline }, 50);
    expect(t.seen.replies).toHaveLength(1);
    expect(t.seen.replies[0]).toMatchObject({ comment_id: 50 });
    expect(t.seen.posted).toEqual([]);
  });

  it('is answered on the pull request otherwise', async () => {
    const t = await follow();
    expect(t.seen.replies).toEqual([]);
    expect(t.seen.posted).toHaveLength(1);
  });
});

describe('the commit it pushes', () => {
  it('is tested, and the result is said', async () => {
    const logged: string[] = [];
    const ok = await follow({ changed: DIFF, deps: { testCommand: 'true', log: (m) => void logged.push(m) } });
    expect(logged).toContain('running the tests: true');
    expect(ok.seen.pushed).toEqual(['f']);
    expect(ok.seen.posted[0]).toMatch(/tests pass/i);
    const bad = await follow({ changed: DIFF, deps: { testCommand: 'exit 3' } });
    expect(bad.seen.posted[0]).toMatch(/did \*\*not\*\* pass/);
    const none = await follow({ changed: DIFF });
    expect(none.seen.posted[0]).toMatch(/not verified|no test suite/i);
  });

  it('is not made for a question, which then waits for no tests', async () => {
    const seen: string[] = [];
    const t = await follow({ deps: { testCommand: 'exit 3', log: (m) => void seen.push(m) } });
    expect(t.seen.pushed).toEqual([]);
    expect(t.seen.posted[0]).toBe('Done: used the helper.');
    expect(seen.filter((m) => m.startsWith('running the tests'))).toEqual([]);
  });

  it('is not called finished when the run stopped early', async () => {
    const t = await follow({ changed: DIFF, chat: () => look('Still going.'), deps: { maxIterations: 2 } });
    expect(t.seen.posted[0]).toMatch(/stopped before it was finished/i);
  });
});

it('a question on an issue comes with the discussion so far', async () => {
  const pr = pullRequest({ viewer: BOT, comments: [{ id: 1, login: 'ann', body: 'EARLIER_REMARK' }], chat: () => say('Answer.') });
  await handleMention(pr.deps, { owner: 'o', repo: 'r', issueNumber: 1, defaultBranch: 'main', question: 'why?', issueTitle: 'T', issueBody: 'B' });
  expect(JSON.stringify(pr.seen.requests[0])).toContain('EARLIER_REMARK');
});
