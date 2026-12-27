import { ChevronRight, XCircle } from 'lucide-react';
import { useState } from 'react';
import { fmtMs, fmtNum } from '../../lib/format';
import { timeline, tokensOf, type TimelineTurn } from '../lib/run';
import type { ToolCall, Turn } from '../types';
import { Empty } from '../ui/Panel';

const PHASES: Record<string, string> = { main: 'Work', verify: 'Verify', self_review: 'Self-review', plan: 'Plan' };
const phaseName = (phase: string): string => PHASES[phase] ?? phase;

function Tool({ call }: { call: ToolCall }) {
  return (
    <li className="grid gap-1 py-2">
      <div className="flex items-center gap-2 text-[12.5px]">
        <code className="font-mono text-[12.5px] font-medium">{call.name}</code>
        {!call.ok && (
          <span className="inline-flex items-center gap-1 text-bad">
            <XCircle aria-hidden className="h-3.5 w-3.5" /> failed
          </span>
        )}
        <span className="tnum ml-auto text-muted">{fmtMs(call.duration_ms)}</span>
      </div>
      {call.args_preview && <code className="block break-all font-mono text-[12px] text-muted">{call.args_preview}</code>}
      {call.error && <p className="break-words text-[12.5px] text-bad">{call.error}</p>}
    </li>
  );
}

function Row({ turn }: { turn: TimelineTurn }) {
  const [open, setOpen] = useState(false);
  const failed = turn.tools.filter((t) => !t.ok).length;
  return (
    <li className="border-b border-line/[0.06] last:border-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="grid w-full grid-cols-[16px_minmax(0,1fr)_56px] items-center gap-3 px-4 py-2.5 text-left text-[13px] transition-colors hover:bg-line/[0.035] md:grid-cols-[16px_120px_minmax(0,1fr)_150px_64px]">
        <ChevronRight aria-hidden className={`h-3.5 w-3.5 text-muted transition-transform ${open ? 'rotate-90' : ''}`} />
        <span className="truncate">
          {phaseName(turn.phase)} <span className="tnum text-muted">{turn.idx}</span>
        </span>
        <span aria-hidden className="relative hidden h-2 rounded-full bg-line/[0.06] md:block">
          <span className="absolute inset-y-0 rounded-full" style={{ left: `${turn.left}%`, width: `${Math.min(turn.width, 100 - turn.left)}%`, background: turn.phase === 'main' ? 'rgb(var(--s0))' : 'rgb(var(--s5))' }} />
        </span>
        <span className="hidden truncate text-[12.5px] text-muted md:block">
          {turn.tools.length ? `${turn.tools.length} tool ${turn.tools.length === 1 ? 'call' : 'calls'}` : 'no tools'}
          {failed > 0 && <span className="text-bad">, {failed} failed</span>}
        </span>
        <span className="tnum text-right text-muted">{fmtMs(turn.latency_ms)}</span>
      </button>
      {open && (
        <div className="px-4 pb-3 md:pl-[52px]">
          <p className="tnum text-[12.5px] text-muted">
            {fmtNum(tokensOf(turn).read)} tokens read, {fmtNum(turn.cache_read)} of them from cache, {fmtNum(turn.output_tokens)} written
            {turn.retries > 0 && `, ${turn.retries} ${turn.retries === 1 ? 'retry' : 'retries'}`}
          </p>
          {turn.tools.length > 0 && (
            <ul className="mt-1 divide-y divide-line/[0.06]">
              {turn.tools.map((t, i) => (
                <Tool key={i} call={t} />
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

/** What the agent did, in order, and where the time went. */
export function Timeline({ turns, tools }: { turns: readonly Turn[]; tools: readonly ToolCall[] }) {
  const laid = timeline(turns, tools);
  if (laid.length === 0) return <Empty title="No model calls were recorded">The run ended before it reached the model.</Empty>;
  return (
    <ol className="border-t border-line/[0.08]">
      {laid.map((t) => (
        <Row key={`${t.phase}-${t.idx}`} turn={t} />
      ))}
    </ol>
  );
}
