import { describe, it, expect } from 'vitest';
import { handlePrReview } from '../../../src/github/handlers.js';
import { commentMarker } from '../../../src/github/threads.js';
import { reviewedMarker } from '../../../src/github/incremental.js';
import type { ReviewFinding } from '../../../src/github/review.js';
import { HEAD, look, pullRequest, say, type World } from '../../helpers/pullRequest.js';

const BOT = 'shipit-forge[bot]';
const finding: ReviewFinding = { file: 'a.js', startLine: 1, endLine: 1, lens: 'security', severity: 'critical', category: 'CWE-89', title: 'SQL injection', body: 'b' };
const thread = { id: 'T', body: `x\n\n${commentMarker(finding)}`, login: 'shipit-forge' };
const review = (w: World, extra = {}) => {
  const pr = pullRequest({ viewer: BOT, ...w });
  return handlePrReview(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1, ...extra }).then(() => pr);
};

describe('a review that did not finish', () => {
  const expensive = { ...look(), usage: { inputTokens: 1_000_000, outputTokens: 1 } };
  it.each<[string, World]>([
    ['used every turn', { chat: () => look() }],
    ['hit the spend cap', { chat: () => expensive, deps: { spendCapPerRunUsd: 0.5 } }],
    ['was cut off at the output limit', { chat: () => say('[{"file":"a.js","startLine":1,"severity":"critical","title":"SQL', 'max_tokens') }],
    ['answered with something that is not findings', { chat: () => say('I looked at the code and it seems reasonable.') }],
    ['reported a finding with no severity', { chat: () => say('[{"file":"a.js","endLine":1,"title":"SQL injection"}]') }],
  ])('that %s never reads as a pass', async (_why, w) => {
    const pr = await review({ ...w, threads: [thread] });
    const posted = pr.seen.reviews[0]!;
    expect(posted.body).not.toMatch(/No blocking issues/);
    expect(posted.body).toMatch(/did not finish/i);
    expect(posted.event).toBe('COMMENT');
    expect(pr.lastEdit()).toMatch(/did not finish/i);
    expect(pr.lastEdit()).not.toMatch(/no blocking issues/i);
    expect(pr.seen.checks[0]!.output.title).toMatch(/did not finish/i);
    expect(pr.seen.checks[0]!.output.text).toContain('"incomplete":true');
    expect(pr.seen.resolved, 'open threads stay open').toEqual([]);
    expect(pr.lastEdit(), 'the commit is not recorded as reviewed').not.toContain('forge-reviewed-sha');
  });

  it('still posts what it found, and still blocks on it', async () => {
    const cut = { ...expensive, text: JSON.stringify([finding]) };
    const pr = await review({ chat: () => cut, deps: { spendCapPerRunUsd: 0.5, reviewDepth: 'light' } });
    expect(pr.seen.reviews[0]!.event).toBe('REQUEST_CHANGES');
    expect(pr.seen.reviews[0]!.comments).toHaveLength(1);
    expect(pr.seen.reviews[0]!.body).toMatch(/did not finish/i);
  });

  it('keeps the commit the last finished review covered', async () => {
    const old = 'c'.repeat(40);
    const pr = pullRequest({
      viewer: BOT,
      comments: [{ id: 5, login: BOT, body: `<!-- forge-review -->\n\n${reviewedMarker(old)}` }],
      chat: () => look(),
    });
    await handlePrReview(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1, incremental: true });
    expect(pr.lastEdit()).toContain(reviewedMarker(old));
    expect(pr.lastEdit()).not.toContain(HEAD);
  });

  it('says so when the run fails, instead of saying "reviewing" forever', async () => {
    const pr = pullRequest({ viewer: BOT, chat: () => new Error('401 provider said no: internal detail') });
    await expect(handlePrReview(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1 })).rejects.toThrow(/401/);
    expect(pr.lastEdit()).toMatch(/did not finish/i);
    expect(pr.lastEdit()).not.toContain('internal detail');
  });
});

describe('a review that finished', () => {
  it('passes, resolves what is fixed, and records the commit', async () => {
    const pr = await review({ threads: [thread], chat: () => say('[]') });
    expect(pr.seen.reviews[0]!.body).toMatch(/No blocking issues/);
    expect(pr.seen.resolved).toEqual(['T']);
    expect(pr.lastEdit()).toContain(reviewedMarker(HEAD));
  });

  it('accepts an answer it had to ask for twice', async () => {
    const pr = await review({ chat: (n) => say(n === 1 ? 'Looks fine to me.' : '[]') });
    expect(pr.seen.requests).toHaveLength(2);
    expect(pr.seen.reviews[0]!.body).toMatch(/No blocking issues/);
  });
});

describe('a finding that is still there after a push', () => {
  const again = () => say(JSON.stringify([finding]));

  it('is not repeated, and still blocks', async () => {
    const pr = await review({ threads: [thread], chat: again, deps: { reviewDepth: 'light' } });
    expect(pr.seen.reviews[0]!.comments).toEqual([]);
    expect(pr.seen.reviews[0]!.event).toBe('REQUEST_CHANGES');
    expect(pr.seen.reviews[0]!.body).not.toMatch(/No blocking issues/);
    expect(pr.seen.reviews[0]!.body).toMatch(/1 earlier finding.* still open/i);
  });

  it('stops blocking once somebody resolved its thread', async () => {
    const pr = await review({ threads: [{ ...thread, resolved: true }], chat: again, deps: { reviewDepth: 'light' } });
    expect(pr.seen.reviews[0]!.event).toBe('COMMENT');
  });
});

describe('whose comment it is', () => {
  const marker = (login: string) => ({ id: 7, login, body: `<!-- forge-review -->\n\n${reviewedMarker(HEAD)}` });

  it.each(['stranger', 'forge-fan', 'other-tool[bot]'])('a marker written by %s does not skip a review', async (login) => {
    const pr = await review({ comments: [marker(login)], chat: () => say('[]') }, { incremental: true });
    expect(pr.seen.requests.length).toBeGreaterThan(0);
    expect(pr.seen.edits.map((e) => e.id), 'and their comment is not edited').not.toContain(7);
  });

  it("Forge's own marker does", async () => {
    const pr = await review({ comments: [marker(BOT)], chat: () => say('[]') }, { incremental: true });
    expect(pr.seen.requests).toHaveLength(0);
  });

  it('reviews in full when Forge cannot tell who it is', async () => {
    const pr = await review({ viewer: undefined, comments: [marker(BOT)], chat: () => say('[]') }, { incremental: true });
    expect(pr.seen.requests.length).toBeGreaterThan(0);
  });

  it('believes the last marker, which is the one Forge appended itself', async () => {
    const body = `<!-- forge-review -->\n\nfinding text ${reviewedMarker(HEAD)}\n\n${reviewedMarker('c'.repeat(40))}`;
    const pr = await review({ comments: [{ id: 7, login: BOT, body }], chat: () => say('[]') }, { incremental: true });
    expect(pr.seen.requests.length).toBeGreaterThan(0);
  });

  it('recognises its threads when posting with the workflow token', async () => {
    // REST calls this account github-actions[bot]; GraphQL calls it github-actions.
    const pr = await review({
      viewer: 'github-actions[bot]',
      threads: [{ ...thread, login: 'github-actions' }],
      chat: () => say(JSON.stringify([finding])),
      deps: { reviewDepth: 'light' },
    });
    expect(pr.seen.reviews[0]!.comments).toEqual([]);
  });

  it('never resolves the thread of a person whose name matches', async () => {
    const pr = await review({ threads: [{ ...thread, type: 'User' }], chat: () => say('[]') });
    expect(pr.seen.resolved).toEqual([]);
  });

  it('shows the reviewer what people wrote, including somebody called forge-fan', async () => {
    const pr = await review({ comments: [{ id: 1, login: 'forge-fan', body: 'PLEASE_LOOK' }, { id: 2, login: BOT, body: 'OLD_BOT_TEXT' }], chat: () => say('[]') });
    const prompt = JSON.stringify(pr.seen.requests[0]);
    expect(prompt).toContain('PLEASE_LOOK');
    expect(prompt).not.toContain('OLD_BOT_TEXT');
  });
});
