import { fmtUsd } from '../../lib/format';
import type { Run, ToolCall, Turn } from '../types';

/** What the model read and wrote. Text it put in the cache was read on the way in, and paid for. */
export function tokensOf(of: Pick<Turn, 'input_tokens' | 'output_tokens' | 'cache_read' | 'cache_write'>): { read: number; written: number; total: number } {
  const read = of.input_tokens + of.cache_read + of.cache_write;
  return { read, written: of.output_tokens, total: read + of.output_tokens };
}

/** What a run cost. That is worked out when it ends, so until then there is no number to give. */
export function costOf(run: Pick<Run, 'status' | 'usd'>, precise = false): string {
  return run.status === 'running' ? '–' : fmtUsd(run.usd, precise);
}

const PHASES: Record<string, string> = { main: 'Work', finder: 'Finder', verify: 'Verify', self_review: 'Self-review', plan: 'Plan' };

/** A part of a run that came up again is stored with its number, as `finder#2`. */
export function phaseName(phase: string): string {
  const [name = phase, nth] = phase.split('#');
  if (!Object.hasOwn(PHASES, name)) return phase;
  return `${PHASES[name]}${nth ? ` #${nth}` : ''}`;
}

export interface TimelineTurn extends Turn {
  /** Percent of the whole run. */
  left: number;
  width: number;
  tools: ToolCall[];
}

const MIN_WIDTH = 0.5;

/** Turns in the order they happened, placed on the run's own time line. */
export function timeline(turns: readonly Turn[], tools: readonly ToolCall[]): TimelineTurn[] {
  if (turns.length === 0) return [];
  const start = Math.min(...turns.map((t) => t.started_at));
  const span = Math.max(1, Math.max(...turns.map((t) => t.started_at + (t.latency_ms ?? 0))) - start);
  return [...turns]
    .sort((a, b) => a.started_at - b.started_at || a.idx - b.idx)
    .map((t) => ({
      ...t,
      left: ((t.started_at - start) / span) * 100,
      width: Math.max(MIN_WIDTH, ((t.latency_ms ?? 0) / span) * 100),
      tools: tools.filter((c) => c.phase === t.phase && c.turn_idx === t.idx),
    }));
}

export interface TranscriptPart {
  type: string;
  text: string;
  name?: string;
  isError?: boolean;
}
export interface TranscriptMessage {
  role: string;
  parts: TranscriptPart[];
}

const get = (v: unknown, key: string): unknown => (typeof v === 'object' && v !== null ? Reflect.get(v, key) : undefined);
const asText = (v: unknown): string => (typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v, null, 2));

function readPart(p: unknown): TranscriptPart {
  const type = asText(get(p, 'type')) || 'text';
  const name = get(p, 'name');
  return {
    type,
    text: asText(type === 'tool_use' ? get(p, 'args') : (get(p, 'content') ?? get(p, 'text'))),
    ...(typeof name === 'string' ? { name } : {}),
    ...(get(p, 'isError') === true ? { isError: true } : {}),
  };
}

function readMessages(value: unknown): TranscriptMessage[] | undefined {
  if (!Array.isArray(value) || !value.every((m) => typeof get(m, 'role') === 'string')) return undefined;
  return value.map((m: unknown) => {
    const content = get(m, 'content');
    return { role: asText(get(m, 'role')), parts: Array.isArray(content) ? content.map(readPart) : [{ type: 'text', text: asText(content) }] };
  });
}

/** The stored conversation, one list per agent segment. Undefined when it is something else, to be shown as text. */
export function readTranscript(raw: string): TranscriptMessage[][] | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const segments = value.map((s: unknown) => readMessages(get(s, 'messages')));
  if (segments.every((s) => s !== undefined)) return segments;
  const plain = readMessages(value);
  return plain && [plain];
}
