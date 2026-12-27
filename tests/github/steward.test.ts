import { describe, it, expect } from 'vitest';
import { defaultConfig, mergeConfig } from '../../src/config.js';
import { GATED_EVENTS } from '../../src/github/permissions.js';
import { planWork } from '../../src/github/plan.js';
import { parseSteward, renderSteward, type StewardState } from '../../src/github/steward.js';

const repository = { owner: { login: 'o' }, name: 'r', default_branch: 'main' };
const pull = (over = {}) => ({ number: 7, state: 'open', head: { ref: 'f', sha: 'h' }, base: { ref: 'main' }, labels: [], ...over });
const plan = (event: string, payload: object, config: object = {}) =>
  planWork(event, { repository, sender: { login: 'ann' }, ...payload }, mergeConfig({ auto_review: 'off', secret_scan: false, code_scan: false, dep_scan: false, ...config }), { surface: 'app', today: 'd' }).work.map((w) => `${w.name}#${w.prNumber ?? ''}${w.writes ? ' writes' : ''}`);

describe('what wakes the steward', () => {
  const says = (body: string, isPr = true) => plan('issue_comment', { action: 'created', comment: { body }, issue: { number: 7, title: 't', ...(isPr ? { pull_request: {} } : {}) } });
  it.each([
    ['/steward', ['steward:start#7 writes']],
    ['/steward stop', ['steward:stop#7 writes']],
    ['@shipit-forge /steward', ['steward:start#7 writes']],
    ['@shipit-forge /steward stop please', ['steward:stop#7 writes']],
    ['/stewardship is hard', []],
  ])('the comment "%s"', (body, work) => {
    expect(says(body)).toEqual(work);
  });

  it('is not an issue', () => {
    expect(says('/steward', false)).toEqual([]);
  });

  it('is a submitted review by a person', () => {
    const review = (over = {}) => ({ action: 'submitted', pull_request: pull(), review: { id: 3, state: 'changes_requested', body: 'x', user: { login: 'ann' } }, ...over });
    expect(plan('pull_request_review', review())).toEqual(['steward:review#7 writes']);
    expect(plan('pull_request_review', review({ action: 'edited' }))).toEqual([]);
    expect(plan('pull_request_review', review({ review: { id: 3, state: 'commented', body: '', user: { login: 'shipit-forge[bot]' } } }))).toEqual([]);
    expect(plan('pull_request_review', review({ pull_request: pull({ state: 'closed' }) }))).toEqual([]);
  });

  it('is CI failing on any branch, and a Forge branch only once', () => {
    const failed = (ref: string) => ({ action: 'completed', check_suite: { conclusion: 'failure', head_branch: ref, head_sha: 'h', pull_requests: [{ number: 7 }] } });
    expect(plan('check_suite', failed('f'))).toEqual(['steward:ci#7 writes']);
    expect(plan('check_suite', failed('forge/x'))).toEqual(['ci#7 writes']);
  });

  it('is a base branch that moved, by a push or a merge', () => {
    expect(plan('push', { ref: 'refs/heads/main' })).toEqual(['steward:base# writes']);
    expect(plan('push', { ref: 'refs/tags/v1' })).toEqual([]);
    expect(plan('push', { ref: 'refs/heads/main', deleted: true })).toEqual([]);
    expect(plan('pull_request', { action: 'closed', pull_request: pull({ merged: true }) })).toEqual(['steward:base#7 writes']);
    expect(plan('pull_request', { action: 'closed', pull_request: pull({ merged: false }) })).toEqual([]);
  });

  it('is nothing at all when the repository turns it off', () => {
    expect(plan('push', { ref: 'refs/heads/main' }, { steward: false })).toEqual([]);
    expect(plan('issue_comment', { action: 'created', comment: { body: '/steward' }, issue: { number: 7, pull_request: {} } }, { steward: false })).toEqual([]);
  });

  it('is never a review from somebody without write access', () => {
    expect(GATED_EVENTS.has('pull_request_review')).toBe(true);
  });
});

describe('its state', () => {
  const state: StewardState = { on: true, pushes: 2, log: ['pushed a fix --> done', 'b'] };
  it('survives a round trip through its comment, whatever the log says', () => {
    expect(parseSteward(renderSteward(state, 10))).toEqual(state);
  });
  it.each([undefined, '', 'text', '<!-- forge-steward: {bad -->', '<!-- forge-steward: {"on":"yes"} -->', '<!-- forge-steward: [] -->'])('is absent in %j', (body) => {
    expect(parseSteward(body)).toBeUndefined();
  });
  it('keeps the newest log lines and says how to stop it', () => {
    const text = renderSteward({ on: true, pushes: 0, log: Array.from({ length: 30 }, (_, i) => `line ${i}`) }, 10);
    expect(text).toContain('line 29');
    expect(text).not.toContain('- line 3\n');
    expect(text).toContain('/steward stop');
    expect(renderSteward({ on: false, pushes: 1, log: [] }, 10)).toContain('`/steward`');
  });
});

describe('starting by itself', () => {
  const opened = (over = {}, action = 'opened') => ({ action, pull_request: pull({ user: { login: 'ann' }, draft: false, head: { ref: 'f', sha: 'h', repo: { full_name: 'o/r' } }, ...over }) });
  const auto = { steward_auto: true };

  it('is off unless the repository asks for it', () => {
    expect(plan('pull_request', opened())).toEqual([]);
    expect(plan('pull_request', opened(), { steward_auto: { people: false, bots: ['renovate'] } })).toEqual([]);
  });

  it.each(['opened', 'reopened', 'ready_for_review', 'synchronize'])('is considered when a pull request is %s', (action) => {
    expect(plan('pull_request', opened({}, action), auto)).toEqual(['steward:auto#7 writes']);
  });

  it.each<[string, object, string]>([
    ['a draft', { draft: true }, 'opened'],
    ['a fork', { head: { ref: 'f', sha: 'h', repo: { full_name: 'eve/r' } } }, 'opened'],
    ['a deleted fork', { head: { ref: 'f', sha: 'h', repo: null } }, 'opened'],
    ['a bot', { user: { login: 'dependabot[bot]' } }, 'opened'],
    ['a new label', {}, 'labeled'],
  ])('is not considered for %s', (_what, over, action) => {
    expect(plan('pull_request', opened(over, action), auto)).toEqual([]);
  });

  it('does not outlive the switch that turns the steward off', () => {
    expect(plan('pull_request', opened(), { ...auto, steward: false })).toEqual([]);
  });

  it.each<[unknown, object]>([
    [undefined, { people: false, bots: [] }],
    [true, { people: true, bots: [] }],
    [false, { people: false, bots: [] }],
    [{ people: true, bots: ['dependabot', 'renovate[bot]'] }, { people: true, bots: ['dependabot', 'renovate[bot]'] }],
    [{ bots: ['dependabot', 3] }, { people: false, bots: ['dependabot'] }],
    [{ people: 'yes' }, { people: false, bots: [] }],
    ['always', { people: false, bots: [] }],
    [null, { people: false, bots: [] }],
  ])('reads %j', (raw, expected) => {
    expect(mergeConfig({ steward_auto: raw }, defaultConfig({})).stewardAuto).toEqual(expected);
  });

  it('can be the default of a whole server, which a repository can refuse', () => {
    const base = defaultConfig({ FORGE_STEWARD_AUTO: '1' });
    expect(base.stewardAuto.people).toBe(true);
    expect(mergeConfig({}, base).stewardAuto.people).toBe(true);
    expect(mergeConfig({ steward_auto: false }, base).stewardAuto).toEqual({ people: false, bots: [] });
  });
});
