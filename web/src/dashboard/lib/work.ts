import type { ToolCall } from '../types';
import { aboutTool } from './tools';

/** One thing the agent opened, looked for, ran or changed. */
export interface Deed {
  text: string;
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
function argument(preview: string, key: string): string | undefined {
  try {
    const args: unknown = JSON.parse(preview);
    const value: unknown = typeof args === 'object' && args !== null ? Reflect.get(args, key) : undefined;
    return typeof value === 'string' ? value : undefined;
  } catch {
    const [, value, end] = new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)("?)`).exec(preview) ?? [];
    if (!value) return undefined;
    const text = value.replace(/\\n/g, ' ').replace(/\\(["\\/])/g, '$1');
    return end ? text : `${text}…`;
  }
}

function subject(call: ToolCall): string {
  const key = Object.hasOwn(SUBJECT, call.name) ? SUBJECT[call.name] : undefined;
  return (key && call.args_preview && argument(call.args_preview, key)) || aboutTool(call.name).name;
}

function listOf(call: ToolCall): keyof Work {
  if (FILES.has(call.name)) return 'files';
  const { kind } = aboutTool(call.name);
  return kind === 'read' ? 'looked' : kind === 'run' ? 'ran' : kind === 'change' ? 'changed' : 'other';
}

/** What a run did, each thing named once, in the order it was first done. */
export function workOf(tools: readonly ToolCall[]): Work {
  const work: Work = { files: [], looked: [], ran: [], changed: [], other: [] };
  for (const call of tools) {
    const list = work[listOf(call)];
    const text = subject(call);
    const failed = call.ok ? 0 : 1;
    const seen = list.find((d) => d.text === text);
    if (seen) {
      seen.times += 1;
      seen.failed += failed;
    } else list.push({ text, times: 1, failed });
  }
  return work;
}
