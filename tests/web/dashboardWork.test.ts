import { describe, expect, it } from 'vitest';
import { triggerName } from '../../web/src/dashboard/lib/names.js';
import { workOf } from '../../web/src/dashboard/lib/work.js';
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
    expect(files).toEqual([{ text: 'a', times: 2, failed: 1 }, { text: 'b', times: 1, failed: 0 }]);
  });

  it('reads arguments that were cut off when they were stored', () => {
    const long = JSON.stringify({ path: 'src/big.ts', content: 'x'.repeat(900) }).slice(0, 600);
    expect(workOf([call('write_file', long)]).changed[0]?.text).toBe('src/big.ts');
    const cut = JSON.stringify({ command: `echo "${'y'.repeat(900)}"` }).slice(0, 600);
    expect(workOf([call('run_bash', cut)]).ran[0]?.text).toMatch(/^echo "y+…$/);
  });

  it.each([['not json'], ['[]'], ['null'], ['{"path":7}'], ['']])('falls back to the name of the tool for %j', (args) => {
    expect(workOf([call('read_file', args)]).files).toEqual([{ text: 'read_file', times: 1, failed: 0 }]);
  });

  it('is empty when no tool was used', () => {
    expect(workOf([])).toEqual({ files: [], looked: [], ran: [], changed: [], other: [] });
  });
});

it('says what set a run off, in words when there are any', () => {
  expect(triggerName('issue_comment.created')).toBe('with a comment');
  expect(triggerName('something.new')).toBe('through something.new');
});
