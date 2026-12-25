import type { Tool } from '../types';

/** What the agent's tools are, and which of them to look at. */

export type ToolKind = 'read' | 'change' | 'run' | 'connected' | 'other';

export const KINDS: Record<ToolKind, string> = { read: 'Read', change: 'Change', run: 'Run', connected: 'Connected', other: 'Other' };

const KNOWN = new Map<string, { kind: ToolKind; about: string }>([
  ['read_file', { kind: 'read', about: 'Opens a file' }],
  ['read_image', { kind: 'read', about: 'Looks at an image' }],
  ['list_dir', { kind: 'read', about: 'Lists a folder' }],
  ['glob', { kind: 'read', about: 'Finds files by name' }],
  ['search', { kind: 'read', about: 'Searches the code' }],
  ['git_history', { kind: 'read', about: 'Reads past commits' }],
  ['write_file', { kind: 'change', about: 'Creates or replaces a file' }],
  ['edit_file', { kind: 'change', about: 'Changes part of a file' }],
  ['multi_edit', { kind: 'change', about: 'Makes several changes at once' }],
  ['run_bash', { kind: 'run', about: 'Runs a command in the sandbox' }],
  ['run_tests', { kind: 'run', about: "Runs the project's tests" }],
  ['spawn_subagent', { kind: 'run', about: 'Hands part of the work on' }],
]);

export interface AboutTool {
  name: string;
  kind: ToolKind;
  about: string;
}

export function aboutTool(name: string): AboutTool {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  if (server && tool) return { name: tool, kind: 'connected', about: `From the ${server} server` };
  return { name, ...(KNOWN.get(name) ?? { kind: 'other', about: '' }) };
}

export const failShare = (t: Pick<Tool, 'calls' | 'errors'>): number => (t.calls ? t.errors / t.calls : 0);

/** From here on a tool is one to look into. */
export const OFTEN = 0.15;
/** One failure in one call says nothing about a tool. */
const ENOUGH = 10;

const most = (tools: readonly Tool[], of: (t: Tool) => number): Tool | undefined => tools.reduce<Tool | undefined>((best, t) => (of(t) > (best ? of(best) : 0) ? t : best), undefined);

export const failsMost = (tools: readonly Tool[]): Tool | undefined => most(tools.filter((t) => t.calls >= ENOUGH), failShare);
export const takesLongest = (tools: readonly Tool[]): Tool | undefined => most(tools, (t) => t.p50_ms ?? 0);

const ORDER: Record<string, (t: Tool) => number> = { calls: (t) => t.calls, errors: failShare, speed: (t) => t.p50_ms ?? 0, time: (t) => t.total_ms ?? 0, last: (t) => t.last_at };

export function sortTools(tools: readonly Tool[], by: string, dir: 'asc' | 'desc'): Tool[] {
  const sign = dir === 'asc' ? 1 : -1;
  if (by === 'name') return [...tools].sort((a, b) => sign * aboutTool(a.name).name.localeCompare(aboutTool(b.name).name));
  const of = Object.hasOwn(ORDER, by) ? ORDER[by] : undefined;
  const value = of ?? ((t: Tool) => t.calls);
  return [...tools].sort((a, b) => sign * (value(a) - value(b)) || a.name.localeCompare(b.name));
}

/** Where a duration is between 0 and 100. Each step is ten times the one before, or everything next to a test run would be a dot at the start. */
export function speedScale(tools: ReadonlyArray<Pick<Tool, 'p95_ms'>>): (ms: number) => number {
  const top = Math.log10(Math.max(10, ...tools.map((t) => t.p95_ms ?? 0)));
  return (ms) => (ms <= 1 ? 0 : Math.min(100, (Math.log10(ms) / top) * 100));
}
