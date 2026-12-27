import { describe, it, expect } from 'vitest';
import type { AgentEvent } from '../../../src/agent/loop.js';
import { defaultConfig, mergeConfig } from '../../../src/config.js';
import { handleCiFailure, handleIssueFix, handleMention, handlePrFollowup, handlePrReview } from '../../../src/github/handlers.js';
import { liveComment, withWorkingComment } from '../../../src/github/flows/live.js';
import { DIFF, HEAD, look, pullRequest, say, type World } from '../../helpers/pullRequest.js';

const tool = (name: string, args: Record<string, unknown> = {}): AgentEvent => ({ type: 'tool', name, args });
const where = { owner: 'o', repo: 'r', commentId: 900 };
const issue = { owner: 'o', repo: 'r', issueNumber: 1 };
const problem = JSON.stringify([{ file: 'a.js', startLine: 1, endLine: 1, lens: 'quality', severity: 'low', category: 'c', title: 'TITLE', body: 'b' }]);
const settle = () => new Promise((done) => setTimeout(done, 0));

/** A clock that moves only when told to. */
function setup(w: Partial<World> = {}, step = 0) {
  let now = 0;
  const pr = pullRequest({ viewer: 'forge[bot]', chat: () => say('DONE'), ...w, deps: { liveProgress: true, now: () => (now += step), ...w.deps } });
  return { ...pr, wait: (ms: number) => void (now += ms) };
}

describe('what a live comment says', () => {
  it('lists each phase, what it did, and which one is running', async () => {
    const t = setup();
    const live = liveComment(t.deps, where, (progress) => `HEADER\n\n${progress}`);
    live.heard('finder', tool('read_file'));
    live.heard('finder', tool('read_file'));
    live.heard('finder', tool('search'));
    t.wait(125_000);
    live.heard('verify', tool('run_tests'));
    await live.stop();
    const { id, body } = t.seen.edits[0] ?? { id: 0, body: '' };
    expect(id).toBe(900);
    expect(body).toMatch(/^HEADER/);
    expect(body).toMatch(/2 min/);
    expect(body).toMatch(/✅ Looking for problems · 2 files read, 1 search/);
    expect(body).toMatch(/🔄 Checking each finding · 1 test run/);
  });

  it('never shows what a tool was given, or a tool it does not know', async () => {
    const t = setup();
    const live = liveComment(t.deps, where, (p) => p);
    t.wait(60_000);
    live.heard('prove:src/secret.ts:4:TITLE', tool('mcp__crm__LOOKUP', { path: '@everyone SECRET' }));
    await live.stop();
    expect(t.seen.edits[0]?.body).toContain('Reproducing findings');
    expect(t.seen.edits[0]?.body).not.toMatch(/SECRET|everyone|LOOKUP|crm|secret\.ts|TITLE/);
  });

  it('does not edit more often than people can read', async () => {
    const t = setup();
    const live = liveComment(t.deps, where, (p) => p);
    for (let i = 0; i < 60; i++) {
      t.wait(1000);
      live.heard('main', tool('read_file'));
      await settle();
    }
    expect(t.seen.edits.length).toBeGreaterThan(2);
    expect(t.seen.edits.length).toBeLessThanOrEqual(4);
  });

  it('is quiet after it stops, and stopping waits for an edit already on its way', async () => {
    const t = setup();
    const order: string[] = [];
    let arrive = () => {};
    t.deps.octokit.rest.issues.updateComment = () => new Promise((done) => (arrive = () => { order.push('edit'); done({}); }));
    const live = liveComment(t.deps, where, (p) => p);
    t.wait(60_000);
    live.heard('main', tool('read_file'));
    const stopped = live.stop().then(() => order.push('stopped'));
    await settle();
    expect(order).toEqual([]);
    arrive();
    await stopped;
    t.wait(60_000);
    live.heard('main', tool('read_file'));
    await live.stop();
    expect(order).toEqual(['edit', 'stopped']);
  });

  it('does not end the work when GitHub refuses an edit', async () => {
    const t = setup();
    t.deps.octokit.rest.issues.updateComment = async () => { throw new Error('rate limited'); };
    const live = liveComment(t.deps, where, (p) => p);
    t.wait(60_000);
    expect(() => live.heard('main', tool('read_file'))).not.toThrow();
    await expect(live.stop()).resolves.toBeUndefined();
  });
});

describe('a comment that becomes the answer', () => {
  it('says that an error stopped it, without the error, and passes it on', async () => {
    const t = setup();
    const work = withWorkingComment(t.deps, issue, 'Working on it.', async () => { throw new Error('token=SECRET'); });
    await expect(work).rejects.toThrow('SECRET');
    expect(t.seen.posted).toEqual(['Working on it.']);
    expect(t.lastEdit()).toMatch(/error stopped/i);
    expect(t.lastEdit()).not.toContain('SECRET');
  });

  it('keeps the answer when only clearing up afterwards failed', async () => {
    const t = setup();
    await expect(withWorkingComment(t.deps, issue, 'x', async (_d, finish) => { await finish('ANSWER'); throw new Error('cleanup'); })).rejects.toThrow('cleanup');
    expect(t.lastEdit()).toBe('ANSWER');
  });

  it('keeps the error of the work when the comment cannot be changed either', async () => {
    const t = setup();
    t.deps.octokit.rest.issues.updateComment = async () => { throw new Error('GitHub is down'); };
    await expect(withWorkingComment(t.deps, issue, 'x', async () => { throw new Error('the first one'); })).rejects.toThrow('the first one');
  });
});

describe('where it is used', () => {
  // Every reading of the clock is a minute later, so every event is worth an edit.
  const MINUTE = 60_000;
  const steps = (last: string) => (turn: number) => (turn < 3 ? look() : say(last));

  it('answers a mention in the comment that said it was on it', async () => {
    const t = setup({ chat: steps('THE ANSWER') }, MINUTE);
    await handleMention(t.deps, { ...issue, question: 'why?', defaultBranch: 'main' });
    expect(t.seen.posted).toHaveLength(1);
    expect(t.seen.edits.some((e) => e.body.includes('🔄'))).toBe(true);
    expect(t.lastEdit()).toBe('THE ANSWER');
  });

  it('says when there is no such skill in the same place', async () => {
    const t = setup();
    await handleMention(t.deps, { ...issue, question: '/nope', defaultBranch: 'main' });
    expect(t.seen.posted).toHaveLength(1);
    expect(t.lastEdit()).toContain('No skill named');
  });

  it('does the same on a pull request, but answers a review thread in the thread', async () => {
    const t = setup({ changed: DIFF, chat: steps('RENAMED') }, MINUTE);
    await handlePrFollowup(t.deps, { owner: 'o', repo: 'r', pullNumber: 1, question: 'rename it' });
    expect(t.seen.posted).toHaveLength(1);
    expect(t.lastEdit()).toContain('RENAMED');
    const thread = setup({ chat: () => say('IN THREAD') });
    await handlePrFollowup(thread.deps, { owner: 'o', repo: 'r', pullNumber: 1, question: 'why?', commentId: 5 });
    expect(thread.seen.posted).toHaveLength(0);
    expect(thread.seen.replies).toMatchObject([{ comment_id: 5, body: 'IN THREAD' }]);
  });

  it('follows a review, and ends with its verdict', async () => {
    const chat = (_n: number, req: { system: string }) => say(req.system.includes('verifier') ? '[{"id":0,"verdict":"confirmed"}]' : problem);
    const t = setup({ chat }, MINUTE);
    await handlePrReview(t.deps, { owner: 'o', repo: 'r', pullNumber: 1 });
    const during = t.seen.edits.slice(0, -1).map((e) => e.body);
    expect(during.length).toBeGreaterThan(0);
    for (const body of during) expect(body, 'or the next review would not find it').toContain('<!-- forge-review -->');
    expect(t.lastEdit()).not.toContain('🔄');
    expect(t.lastEdit()).toMatch(/finding/i);
  });

  it('ends a review that failed with the failure, not with its progress', async () => {
    const t = setup({ chat: (n) => (n === 1 ? look() : new Error('PROVIDER')) }, MINUTE);
    await expect(handlePrReview(t.deps, { owner: 'o', repo: 'r', pullNumber: 1 })).rejects.toThrow();
    expect(t.lastEdit()).toMatch(/error stopped it/);
    expect(t.lastEdit()).not.toContain('🔄');
  });

  it('follows a fix, and says so when it fails', async () => {
    const args = { owner: 'o', repo: 'r', defaultBranch: 'main', issueNumber: 1, issueTitle: 'T', issueBody: null };
    const t = setup({ changed: DIFF, chat: steps('FIXED') }, MINUTE);
    await handleIssueFix(t.deps, args);
    expect(t.seen.edits.some((e) => e.body.includes('🔄'))).toBe(true);
    expect(t.lastEdit()).toContain('fix ready');
    const bad = setup({ chat: () => new Error('PROVIDER') });
    await expect(handleIssueFix(bad.deps, args)).rejects.toThrow('PROVIDER');
    expect(bad.lastEdit()).toMatch(/error stopped/i);
  });

  it('follows a CI fix too', async () => {
    const t = setup({ changed: DIFF, chat: steps('GREEN') }, MINUTE);
    t.deps.octokit.rest.repos.listCommits = async () => ({ data: [{ commit: { message: 'work' } }] });
    t.deps.octokit.rest.checks.listForRef = async () => ({ data: { check_runs: [{ id: 1, name: 'test', conclusion: 'failure' }] } });
    await handleCiFailure(t.deps, { owner: 'o', repo: 'r', pullNumber: 1, headBranch: 'forge/x', headSha: HEAD });
    expect(t.seen.edits.some((e) => e.body.includes('🔄'))).toBe(true);
    expect(t.lastEdit()).toContain('pushed a CI fix');
  });
});

describe('turning it off', () => {
  it('is a setting, and then a mention is answered in a single comment', async () => {
    expect(defaultConfig({}).liveProgress).toBe(true);
    expect(defaultConfig({ FORGE_LIVE_PROGRESS: '0' }).liveProgress).toBe(false);
    expect(mergeConfig({ live_progress: false }, defaultConfig({})).liveProgress).toBe(false);
    expect(mergeConfig({ live_progress: 'no' }, defaultConfig({})).liveProgress).toBe(true);
    const t = setup({ deps: { liveProgress: false }, chat: () => say('ONCE') });
    await handleMention(t.deps, { ...issue, question: 'why?', defaultBranch: 'main' });
    expect([t.seen.posted, t.seen.edits]).toEqual([['ONCE'], []]);
  });

  it('leaves a review with its two comments, and nothing in between', async () => {
    const t = setup({ deps: { liveProgress: false }, chat: (n) => (n < 3 ? look() : say('[]')) }, 60_000);
    await handlePrReview(t.deps, { owner: 'o', repo: 'r', pullNumber: 1 });
    expect(t.seen.edits).toHaveLength(1);
  });
});
