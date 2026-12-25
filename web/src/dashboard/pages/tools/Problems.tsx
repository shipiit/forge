import { fmtAgo, fmtNum } from '../../../lib/format';
import { aboutTool } from '../../lib/tools';
import type { ToolProblem } from '../../types';

/** Failures that said the same thing, most frequent first. `onOpen` is left out where the tool is known already. */
export function Problems({ rows, onOpen }: { rows: readonly ToolProblem[]; onOpen?: (tool: string) => void }) {
  return (
    <ul className="border-t border-line/[0.08]">
      {rows.map((p) => (
        <li key={`${p.name} ${p.error}`} className="relative flex gap-3 border-b border-line/[0.06] px-4 py-3 last:border-0 hover:bg-line/[0.035]">
          <span className="tnum mt-px h-fit min-w-[34px] rounded-md bg-bad/[0.12] px-1.5 py-0.5 text-center text-[12px] font-semibold text-bad" title={`${fmtNum(p.n)} times`}>
            {fmtNum(p.n)}×
          </span>
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 break-words text-[13px]">{p.error ?? 'It did not say why.'}</p>
            <p className="mt-1 flex items-baseline gap-2 text-[12px] text-muted">
              {onOpen && (
                <button type="button" onClick={() => onOpen(p.name)} className="row-link truncate font-mono text-text">
                  {aboutTool(p.name).name}
                </button>
              )}
              <span className="whitespace-nowrap">last {fmtAgo(p.last_at)}</span>
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}
