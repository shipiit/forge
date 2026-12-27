import { fmtNum } from '../../lib/format';
import type { Run, ToolCall } from '../types';
import { aboutTool } from './tools';

/** One thing the agent opened, looked for, ran or changed. */
export interface Deed {
  text: string;
  /** False when the text was cut, or is only the name of the tool. It is no file's address then. */
  whole: boolean;
  times: number;
  failed: number;
}
export interface Work {
  files: Deed[];
  looked: Deed[];
  ran: Deed[];
  changed: Deed[];
  other: Deed[];
}

/** The argument that says what a call was about, for each tool that has one. */
const SUBJECT: Record<string, string> = {
  read_file: 'path',
  read_image: 'path',
  list_dir: 'path',
  git_history: 'path',
  search: 'pattern',
  glob: 'pattern',
  write_file: 'path',
  edit_file: 'path',
  multi_edit: 'path',
  run_bash: 'command',
  run_tests: 'command',
  spawn_subagent: 'task',
};
const FILES = new Set(['read_file', 'read_image']);

/** Arguments are stored up to a length, so the end of them may be missing. */
function argument(preview: string, key: string): { text: string; whole: boolean } | undefined {
  try {
    const args: unknown = JSON.parse(preview);
    const value: unknown = typeof args === 'object' && args !== null ? Reflect.get(args, key) : undefined;
    return typeof value === 'string' && value ? { text: value, whole: true } : undefined;
  } catch {
    const start = `"${key}":"`;
    const at = preview.indexOf(start);
    if (at < 0) return undefined;
    const [, value, end] = /^((?:[^"\\]|\\.)*)("?)/.exec(preview.slice(at + start.length)) ?? [];
    if (!value) return undefined;
    const text = value.replace(/\\([nrt"\\/])/g, (_, c: string) => ('nrt'.includes(c) ? ' ' : c));
    return end ? { text, whole: true } : { text: `${text}…`, whole: false };
  }
}

function subject(call: ToolCall): { text: string; whole: boolean } {
  const key = Object.hasOwn(SUBJECT, call.name) ? SUBJECT[call.name] : undefined;
  return (key && call.args_preview ? argument(call.args_preview, key) : undefined) ?? { text: aboutTool(call.name).name, whole: false };
}

function listOf(call: ToolCall): keyof Work {
  if (FILES.has(call.name)) return 'files';
  // Work handed on is not a command. What the sub-agent ran is recorded by itself.
  if (call.name === 'spawn_subagent') return 'other';
  const { kind } = aboutTool(call.name);
  return kind === 'read' ? 'looked' : kind === 'run' ? 'ran' : kind === 'change' ? 'changed' : 'other';
}

/** What a run did, each thing named once, in the order it was first done. */
export function workOf(tools: readonly ToolCall[]): Work {
  const work: Work = { files: [], looked: [], ran: [], changed: [], other: [] };
  for (const call of tools) {
    const list = work[listOf(call)];
    const { text, whole } = subject(call);
    const failed = call.ok ? 0 : 1;
    const seen = list.find((d) => d.text === text);
    if (seen) {
      seen.times += 1;
      seen.failed += failed;
    } else list.push({ text, whole, times: 1, failed });
  }
  return work;
}

export const count = (n: number, one: string, many = `${one}s`): string => `${fmtNum(n)} ${n === 1 ? one : many}`;

const succeeded = (deeds: readonly Deed[]): number => deeds.filter((d) => d.times > d.failed).length;

/** A path the model guessed may not exist, and a cut one is not a path. */
export const wasOpened = (d: Deed): boolean => d.whole && d.times > d.failed;

/** Tool calls are deleted after a while and turns are not, so none on record is not the same as none made. */
export function noTools(tools: number, turns: number, status: string): string | undefined {
  return tools === 0 && turns > 0 && status !== 'running' ? 'It used no tools, or the run is old enough that they were deleted.' : undefined;
}

export function openedTitle(files: readonly Deed[]): string {
  const worked = succeeded(files);
  return worked ? `Opened ${count(worked, 'file')}` : 'Tried to open files, and could not';
}

export function changedTitle(changed: readonly Deed[]): string {
  const worked = succeeded(changed);
  return worked ? `Changed ${count(worked, 'file')}` : 'Tried to change files, and could not';
}

/** Commands, unlike files, count each time: the same one run again is more work, and so is one that failed. */
export function ranTitle(ran: readonly Deed[]): string {
  return `Ran ${count(ran.reduce((n, d) => n + d.times, 0), 'command')}`;
}

/** A turn is stored once it is over, so a run that has none may still be in its first. */
export function givenTo(flow: string, turns: number, status: string): string {
  if (turns === 0) return status === 'running' ? 'Its first turn has not finished yet.' : 'Nothing. No model call was recorded.';
  return flow === 'review' ? 'The change, the files it touches, the description and the discussion, all before its first turn.' : 'Its instructions and what was asked, before its first turn.';
}

/** What it means that a review left no findings. A review with nothing new to look at never calls the model. */
export function reviewEnd(run: Pick<Run, 'flow' | 'status' | 'stopped_by'>, turns: number): string | undefined {
  if (run.flow !== 'review' || run.status !== 'ok') return undefined;
  if (turns === 0) return 'There was nothing for the model to look at.';
  return run.stopped_by === 'end' ? 'No findings were recorded. The review on GitHub says whether it could finish.' : 'It stopped before it was done, so finding nothing says little.';
}
