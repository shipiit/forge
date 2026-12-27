import { describe, expect, it } from 'vitest';
import { costOf } from '../../web/src/dashboard/lib/run.js';
import { triggerName } from '../../web/src/dashboard/lib/names.js';
import { changedTitle, givenTo, noTools, openedTitle, ranTitle, wasOpened, reviewEnd, workOf } from '../../web/src/dashboard/lib/work.js';
import type { ToolCall } from '../../web/src/dashboard/types.js';

const call = (name: string, args: unknown, over: Partial<ToolCall> = {}): ToolCall => ({
  phase: 'main', turn_idx: 1, name, args_preview: args === undefined ? null : typeof args === 'string' ? args : JSON.stringify(args), duration_ms: 1, ok: 1, error: null, output_bytes: 1, ...over,
});

describe('what a run did, in the order a person asks', () => {
  it('tells reading, searching, running and changing apart', () => {
    const work = workOf([
      call('read_file', { path: 'src/a.ts' }),
      call('search', { pattern: 'charge\\(' }),
      call('glob', { pattern: '**/*.sql' }),
      call('list_dir', {}),
      call('git_history', { mode: 'log' }),
      call('run_bash', { command: 'npm test' }),
      call('run_tests', undefined),
      call('edit_file', { path: 'src/a.ts', old_string: 'x', new_string: 'y' }),
      call('mcp__linear__get_issue', { id: 'PAY-1' }),
    ]);
    expect(work.files.map((f) => f.text)).toEqual(['src/a.ts']);
    expect(work.looked.map((f) => f.text)).toEqual(['charge\\(', '**/*.sql', 'list_dir', 'git_history']);
    expect(work.ran.map((f) => f.text)).toEqual(['npm test', 'run_tests']);
    expect(work.changed.map((f) => f.text)).toEqual(['src/a.ts']);
    expect(work.other.map((f) => f.text)).toEqual(['get_issue']);
  });

  it('names a file once, with how often it was opened and how often that failed', () => {
    const { files } = workOf([call('read_file', { path: 'a' }), call('read_file', { path: 'b' }), call('read_file', { path: 'a', offset: 9 }, { ok: 0 })]);
    expect(files).toEqual([{ text: 'a', whole: true, times: 2, failed: 1 }, { text: 'b', whole: true, times: 1, failed: 0 }]);
  });

  it('reads arguments that were cut off when they were stored', () => {
    const long = JSON.stringify({ path: 'src/big.ts', content: 'x'.repeat(900) }).slice(0, 600);
    expect(workOf([call('write_file', long)]).changed[0]?.text).toBe('src/big.ts');
    const cut = JSON.stringify({ command: `echo "${'y'.repeat(900)}"` }).slice(0, 600);
    expect(workOf([call('run_bash', cut)]).ran[0]).toMatchObject({ text: expect.stringMatching(/^echo "y+…$/), whole: false });
    expect(workOf([call('write_file', long)]).changed[0]?.whole).toBe(true);
  });

  it.each([['not json'], ['[]'], ['null'], ['{"path":7}'], ['']])('falls back to the name of the tool for %j', (args) => {
    expect(workOf([call('read_file', args)]).files).toEqual([{ text: 'read_file', whole: false, times: 1, failed: 0 }]);
  });

  it('unescapes a cut-off command once, so a backslash stays one', () => {
    const cut = JSON.stringify({ command: `printf "a\\n"\tb\n${'y'.repeat(900)}` }).slice(0, 600);
    expect(workOf([call('run_bash', cut)]).ran[0]?.text).toMatch(/^printf "a\\n" b y+…$/);
  });

  it('does not take work handed on for a command', () => {
    const work = workOf([call('spawn_subagent', { task: 'look at the tests' })]);
    expect([work.ran, work.other.map((d) => d.text)]).toEqual([[], ['look at the tests']]);
  });

  it('is empty when no tool was used', () => {
    expect(workOf([])).toEqual({ files: [], looked: [], ran: [], changed: [], other: [] });
  });
});

it('says what set a run off, in words when there are any', () => {
  expect(triggerName('issue_comment.created')).toBe('with a comment');
  expect(triggerName('something.new')).toBe('through something.new');
  // The Action records the event without its action, and the command line records the command.
  expect(triggerName('issue_comment')).toBe('with a comment');
  expect(triggerName('forge fix')).toBe('from the command line');
});

describe('what a run says about itself is true', () => {
  const deed = (times: number, failed: number) => ({ text: 'a', whole: true, times, failed });
  it('counts a file as changed only when a change to it worked', () => {
    expect(changedTitle([deed(1, 0), deed(2, 1), deed(1, 1)])).toBe('Changed 2 files');
    expect(changedTitle([deed(3, 2)])).toBe('Changed 1 file');
    expect(changedTitle([deed(2, 2)])).toBe('Tried to change files, and could not');
  });
  it('counts a file as opened only when it could be', () => {
    expect(openedTitle([deed(1, 0), deed(1, 1)])).toBe('Opened 1 file');
    expect(openedTitle([deed(1, 1)])).toBe('Tried to open files, and could not');
  });
  it('counts every time a command ran, also when it failed or was the same one', () => {
    expect(ranTitle([deed(4, 1), deed(1, 0)])).toBe('Ran 5 commands');
    expect(ranTitle([deed(1, 0)])).toBe('Ran 1 command');
    expect(ranTitle([deed(2, 2)])).toBe('Ran 2 commands');
  });
  it('gives no cost for a run in progress: it is worked out at the end', () => {
    expect(costOf({ status: 'running', usd: 0 })).toBe('–');
    expect(costOf({ status: 'ok', usd: 0 })).toBe('$0.00');
    expect(costOf({ status: 'failed', usd: 0.004 })).toBe('$0.0040');
    expect([costOf({ status: 'ok', usd: 12.345 }), costOf({ status: 'ok', usd: 12.345 }, true)]).toEqual(['$12.35', '$12.35']);
  });
  it('links only to a file that was opened, by its whole path', () => {
    expect([deed(2, 1), deed(1, 1), { ...deed(1, 0), whole: false }].map(wasOpened)).toEqual([true, false, false]);
  });
  it('does not take missing records for no tools: they are deleted after a while, and a first one may still be running', () => {
    expect(noTools(0, 1, 'ok')).toMatch(/or the run is old enough/);
    expect(noTools(0, 1, 'running')).toBeUndefined();
    expect(noTools(0, 0, 'ok')).toBeUndefined();
    expect(noTools(3, 1, 'ok')).toBeUndefined();
  });
  it('says a review stopped early only when it did', () => {
    const run = { flow: 'review', status: 'ok', stopped_by: 'end' };
    expect(reviewEnd(run, 1)).toBe('No findings were recorded. The review on GitHub says whether it could finish.');
    expect(reviewEnd({ ...run, stopped_by: 'budget' }, 1)).toMatch(/stopped before it was done/);
    expect(reviewEnd({ ...run, stopped_by: null }, 0)).toBe('There was nothing for the model to look at.');
    expect(reviewEnd({ ...run, status: 'failed' }, 1)).toBeUndefined();
    expect(reviewEnd({ ...run, flow: 'fix' }, 1)).toBeUndefined();
  });
  it('says what the model was given only when there was a model call', () => {
    expect(givenTo('review', 0, 'ok')).toBe('Nothing. No model call was recorded.');
    expect(givenTo('review', 0, 'running')).toBe('Its first turn has not finished yet.');
    expect(givenTo('review', 2, 'running')).toMatch(/^The change/);
    expect(givenTo('fix', 2, 'ok')).toMatch(/^Its instructions/);
  });
});
