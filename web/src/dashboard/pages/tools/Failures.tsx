import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { fmtAgo, fmtMs } from '../../../lib/format';
import { useLinks } from '../../hooks/useLinks';
import { flowName } from '../../lib/names';
import { aboutTool } from '../../lib/tools';
import type { ToolFailure } from '../../types';
import { ToolIcon } from '../../ui/ToolIcon';

const pretty = (args: string): string => {
  try {
    return JSON.stringify(JSON.parse(args), null, 2);
  } catch {
    // Long ones are stored cut off, and then they are not JSON any more.
    return args;
  }
};

function Failure({ f, named }: { f: ToolFailure; named: boolean }) {
  const [open, setOpen] = useState(false);
  const link = useLinks();
  return (
    <li className="border-b border-line/[0.06] last:border-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-line/[0.035]">
        {named && <ToolIcon tool={f.name} />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px]">
            {named && <span className="mr-2 font-mono text-[12.5px] font-medium">{aboutTool(f.name).name}</span>}
            {f.error ?? 'It did not say why.'}
          </span>
          <span className="mt-0.5 block truncate text-[12px] text-muted">{flowName(f.flow)} in {f.owner}/{f.repo}</span>
        </span>
        <span className="shrink-0 text-[12.5px] text-muted">{fmtAgo(f.started_at)}</span>
        <ChevronRight aria-hidden className={`h-4 w-4 shrink-0 text-faint transition-transform duration-150 ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && (
        <div className={`grid gap-3 pb-4 pr-4 text-[12.5px] ${named ? 'pl-4 sm:pl-[60px]' : 'pl-4'}`}>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-bad/25 bg-bad/[0.06] px-3 py-2.5 font-mono leading-relaxed">{f.error ?? 'It did not say why.'}</pre>
          {f.args_preview && (
            <div>
              <p className="mb-1.5 text-muted">Called with</p>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line/[0.1] bg-line/[0.03] px-3 py-2.5 font-mono leading-relaxed">{pretty(f.args_preview)}</pre>
            </div>
          )}
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted">
            <Link to={link(`/runs/${f.run_id}`)} className="rounded text-text underline decoration-line/30 underline-offset-2 hover:decoration-current">Open the run</Link>
            <span>Turn {f.turn_idx}</span>
            {f.duration_ms !== null && <span>Took {fmtMs(f.duration_ms)}</span>}
          </p>
        </div>
      )}
    </li>
  );
}

/** Failed calls, newest first. Each opens to what it was asked and what it answered. */
export function Failures({ rows, named = true }: { rows: readonly ToolFailure[]; named?: boolean }) {
  return (
    <ul className="border-t border-line/[0.08]">
      {rows.map((f, i) => (
        <Failure key={`${f.run_id} ${f.turn_idx} ${f.name} ${i}`} f={f} named={named} />
      ))}
    </ul>
  );
}
