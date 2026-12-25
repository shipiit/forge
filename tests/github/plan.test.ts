import { describe, it, expect } from 'vitest';
import { mergeConfig } from '../../src/config.js';
import { planWork, type PlanOptions } from '../../src/github/plan.js';

const repository = { owner: { login: 'o' }, name: 'r', default_branch: 'main' };
const issue = { number: 5, title: 'bug', body: 'b' };
const pull = (over = {}) => ({ number: 7, title: 'T', body: '', draft: false, merged: false, labels: [], head: { ref: 'f', sha: 'h' }, base: { ref: 'main', sha: 'b' }, ...over });

function plan(event: string, payload: object, config: object = {}, opts: Partial<PlanOptions> = {}) {
  const out = planWork(event, { repository, ...payload }, mergeConfig(config), { surface: 'app', today: '2026-01-02', ...opts });
  return { ...out, names: out.work.map((w) => w.name), writes: out.work.map((w) => w.writes) };
}

describe('issues', () => {
  it('diagnoses a new issue on the App, and leaves it to the label on the Action', () => {
    expect(plan('issues', { action: 'opened', issue }).names).toEqual(['analyze']);
    expect(plan('issues', { action: 'opened', issue }, {}, { surface: 'action' }).names).toEqual([]);
  });

  it.each(['app', 'action'] as const)('opens a pull request for the trigger label on the %s', (surface) => {
    expect(plan('issues', { action: 'labeled', issue, label: { name: 'agent-fix' } }, {}, { surface }).names).toEqual(['fix']);
    expect(plan('issues', { action: 'labeled', issue, label: { name: 'other' } }, {}, { surface }).names).toEqual([]);
  });

  it('honours auto_fix', () => {
    expect(plan('issues', { action: 'opened', issue }, { auto_fix: 'opened' }).names).toEqual(['fix']);
    expect(plan('issues', { action: 'opened', issue }, { auto_fix: 'off' }).names).toEqual([]);
  });
});

describe('pull requests', () => {
  const open = (action: string, over = {}, config = {}) => plan('pull_request', { action, pull_request: pull(over) }, config).names;

  it.each(['opened', 'synchronize', 'ready_for_review'])('scans, then reviews, on %s', (action) => {
    expect(open(action)).toEqual(['scan', 'review']);
  });

  it('scans a draft without reviewing it', () => {
    expect(open('opened', { draft: true })).toEqual(['scan']);
  });

  it('honours review_behavior, filters and the subscription label', () => {
    expect(open('synchronize', {}, { review_behavior: 'opened' })).toEqual(['scan']);
    expect(open('synchronize', { labels: [{ name: 'forge:review-always' }] }, { review_behavior: 'opened' })).toEqual(['scan', 'review']);
    expect(open('opened', {}, { filters: [{ field: 'base_branch', operator: 'equals', value: 'dev' }] })).toEqual(['scan']);
  });

  it('does not scan when every scan is off', () => {
    expect(open('opened', {}, { secret_scan: false, code_scan: false, dep_scan: false })).toEqual(['review']);
  });

  it('records a merged one when the history is on', () => {
    expect(open('closed', { merged: true, merged_at: '2026-01-01T00:00:00Z' }, { history: true, steward: false })).toEqual(['history']);
  });
});

describe('commands', () => {
  const say = (body: string, on: object = issue, config = {}) => plan('issue_comment', { action: 'created', issue: on, comment: { body } }, config);

  it('understands the mention before the command, on both surfaces', () => {
    expect(say('@shipit-forge /fix').names).toEqual(['fix']);
  });

  it('keeps `review always`', () => {
    expect(say('/review always', { ...issue, pull_request: {} }).names).toEqual(['review']);
  });

  it('runs a routine by name, unless it is not manual', () => {
    const routines = [{ name: 'digest' }, { name: 'nightly', schedule: '0 9 * * *', manual: false }];
    expect(say('/run digest', issue, { routines }).names).toEqual(['routine:digest']);
    expect(say('/run nightly', issue, { routines })).toMatchObject({ names: [], reason: expect.stringMatching(/not manually runnable/) });
    expect(say('/run nope', issue, { routines })).toMatchObject({ names: [], reason: expect.stringMatching(/no routine named "nope"/i) });
  });
});

describe('failing CI', () => {
  const ci = (event: string, over = {}) => {
    const run = { conclusion: 'failure', head_sha: 'h', pull_requests: [{ number: 7, head: { ref: 'forge/issue-1', sha: 'h' } }], ...over };
    return plan(event, { action: 'completed', [event]: run }, {}, { surface: 'action' });
  };

  it.each(['check_suite', 'workflow_run'])('is fixed on a Forge branch after %s', (event) => {
    expect(ci(event).names).toEqual(['ci']);
  });

  it('is left alone when it passed or is not finished, and on another branch is for the steward', () => {
    expect(ci('check_suite', { conclusion: 'success' }).names).toEqual([]);
    expect(plan('check_suite', { action: 'requested', check_suite: { conclusion: null } }).names).toEqual([]);
    expect(ci('check_suite', { pull_requests: [{ number: 7, head: { ref: 'mine', sha: 'h' } }] }).names).toEqual(['steward:ci']);
  });
});

describe('routines', () => {
  const routines = [
    { name: 'digest', schedule: '0 9 * * *' },
    { name: 'sweep', schedule: '0 3 * * 1', write: true },
    { name: 'greet', events: ['pull_request.opened'] },
  ];

  it.each(['app', 'action'] as const)('react to events on the %s', (surface) => {
    const out = plan('pull_request', { action: 'opened', pull_request: pull() }, { routines, auto_review: 'off' }, { surface });
    expect(out.names).toEqual(['scan', 'routine:greet']);
  });

  it('run on the cron that fired', () => {
    expect(plan('schedule', { schedule: '0 3 * * 1' }, { routines }).names).toEqual(['routine:sweep']);
    expect(plan('schedule', { schedule: '1 1 1 1 1' }, { routines }).names).toEqual([]);
  });

  it('run by hand from the Actions tab: the one named, or every scheduled one', () => {
    expect(plan('workflow_dispatch', { inputs: { routine: 'digest' } }, { routines }).names).toEqual(['routine:digest']);
    expect(plan('workflow_dispatch', {}, { routines }).names).toEqual(['routine:digest', 'routine:sweep']);
  });

  it('say so when the one asked for does not exist', () => {
    expect(plan('workflow_dispatch', { inputs: { routine: 'nope' } }, { routines }).reason).toMatch(/no routine named "nope"/);
  });

  it('come from the workflow file when it names a skill, a prompt or a routine', () => {
    const inputs = { skillName: 'commit-summary', extraPrompt: undefined, inlineSkill: undefined };
    expect(plan('schedule', { schedule: '0 9 * * *' }, {}, { inputs }).names).toEqual(['routine:commit-summary']);
    expect(plan('workflow_dispatch', {}, {}, { inputs: { extraPrompt: 'Summarize the week.' } }).names).toEqual(['routine:workflow']);
    expect(plan('schedule', { schedule: '9 9 9 9 9' }, { routines }, { inputs: { routine: 'digest' } }).names).toEqual(['routine:digest']);
  });

  it('may write only when they say so', () => {
    expect(plan('schedule', { schedule: '0 3 * * 1' }, { routines }).writes).toEqual([true]);
    expect(plan('schedule', { schedule: '0 9 * * *' }, { routines }).writes).toEqual([false]);
  });

  it('work without a repository in the payload, which a schedule may omit', () => {
    const out = planWork('schedule', { schedule: '0 9 * * *' }, mergeConfig({ routines }), {
      surface: 'action', today: '2026-01-02', repository: { owner: 'o', repo: 'r', defaultBranch: 'main' },
    });
    expect(out.work.map((w) => w.name)).toEqual(['routine:digest']);
    expect(planWork('schedule', {}, mergeConfig({ routines }), { surface: 'action', today: '2026-01-02' }).work).toEqual([]);
  });
});

it('gives only the work that pushes a token that can push', () => {
  expect(plan('pull_request', { action: 'opened', pull_request: pull() }).writes).toEqual([false, false]);
  expect(plan('issues', { action: 'labeled', issue, label: { name: 'agent-fix' } }).writes).toEqual([true]);
});

it('says why there is nothing to do', () => {
  expect(plan('star', {}).reason).toMatch(/not handled/);
});

describe('a call to the API', () => {
  const routines = [{ name: 'triage', write: true }, { name: 'nightly', schedule: '0 9 * * *', manual: false }, { name: 'on-deploy', events: ['repository_dispatch.deployed'] }];
  const call = (action: string, client_payload: unknown = {}, surface: 'app' | 'action' = 'app') =>
    plan('repository_dispatch', { action, branch: 'main', client_payload }, { routines }, { surface });

  it.each(['app', 'action'] as const)('starts a routine by name on the %s', (surface) => {
    const out = call('forge-routine', { routine: 'triage', text: 'alert 42 fired' }, surface);
    expect(out.names).toEqual(['routine:triage']);
    expect(out.writes).toEqual([true]);
  });

  it('answers on an issue when it names one, and only a real number is one', () => {
    expect(call('forge-routine', { routine: 'triage', issue: 12 }).work[0]?.issueNumber).toBe(12);
    for (const issue of [0, -1, 1.5, '12; x', null]) expect(call('forge-routine', { routine: 'triage', issue }).work[0]?.issueNumber).toBeUndefined();
  });

  it.each<[string, unknown, RegExp]>([
    ['one that is not manual', { routine: 'nightly' }, /not manually runnable/],
    ['one that does not exist', { routine: 'nope' }, /no routine named "nope"/],
    ['none at all', {}, /client_payload\.routine/],
    ['something that is not a name', { routine: { a: 1 } }, /client_payload\.routine/],
    ['nothing', null, /client_payload\.routine/],
  ])('refuses %s, and says why', (_what, payload, why) => {
    expect(call('forge-routine', payload)).toMatchObject({ names: [], reason: expect.stringMatching(why) });
  });

  it('leaves other systems their own event types, unless a routine lists them', () => {
    expect(call('deployed', { routine: 'triage' }).names).toEqual(['routine:on-deploy']);
    expect(call('something-else', { routine: 'triage' }).names).toEqual([]);
  });
});

describe('Re-run, from the Checks tab', () => {
  const rerun = (external_id: string, action = 'rerequested') => plan('check_run', { action, check_run: { external_id } });

  it('repeats the check it was pressed on', () => {
    expect(rerun('forge-review:7').work).toMatchObject([{ name: 'review', prNumber: 7, writes: false }]);
    expect(rerun('forge-scan:7').work).toMatchObject([{ name: 'scan' }]);
  });
  it.each(['', 'build', 'forge-review:', 'forge-review:7x', 'x-forge-review:7'])('leaves %j alone', (id) => {
    expect(rerun(id).names).toEqual([]);
  });
  it('leaves a check that only finished alone', () => {
    expect(rerun('forge-review:7', 'completed').names).toEqual([]);
  });
  it('repeats both when all of them are asked for again', () => {
    const suite = (pull_requests: object[]) => plan('check_suite', { action: 'rerequested', check_suite: { pull_requests } }).names;
    expect(suite([{ number: 7 }])).toEqual(['scan', 'review']);
    expect(suite([])).toEqual([]);
  });
});
