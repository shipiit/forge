import { Link } from 'react-router-dom';
import { fmtNum, fmtTime, fmtUsd } from '../../../lib/format';
import { useLinks } from '../../hooks/useLinks';
import { byDay } from '../../lib/days';
import { kindLook } from '../../lib/kinds';
import { flowName, outputName } from '../../lib/names';
import type { Output } from '../../types';
import { Outside } from '../../ui/Outside';

function Delivery({ o }: { o: Output }) {
  const link = useLinks();
  const { icon: Icon, color } = kindLook(o.kind);
  return (
    <li className="group relative flex gap-3.5 px-4 py-3 transition-colors hover:bg-line/[0.035]">
      {/* The line from one to the next. The icon's own background interrupts it. */}
      <span aria-hidden className="absolute bottom-0 left-[31px] top-0 w-px bg-line/[0.1] group-first:top-3 group-last:bottom-auto group-last:h-3" />
      <span className="relative grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line/[0.12] bg-panel" style={{ color }}>
        <Icon aria-hidden className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-medium leading-5">
          <Outside url={o.url}>{o.title ?? o.ref ?? outputName(o.kind)}</Outside>
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-muted">
          <span>{outputName(o.kind)}</span>
          {o.title && o.ref && <code className="max-w-[160px] truncate rounded bg-line/[0.07] px-1.5 font-mono text-[11.5px] leading-[18px]">{o.ref}</code>}
          <span className="truncate">in <span className="text-text">{o.owner}/{o.repo}</span></span>
        </p>
        <p className="mt-0.5 text-[12.5px] text-muted sm:hidden"><Made o={o} to={link(`/runs/${o.run_id}`)} /></p>
      </div>
      <p className="hidden w-[190px] shrink-0 self-center truncate text-[12.5px] text-muted sm:block"><Made o={o} to={link(`/runs/${o.run_id}`)} /></p>
      <div className="tnum w-[68px] shrink-0 self-center text-right text-[12.5px]">
        <time dateTime={new Date(o.created_at).toISOString()} className="block">{fmtTime(o.created_at)}</time>
        <span className="block text-muted" title="What the run cost">{fmtUsd(o.usd)}</span>
      </div>
    </li>
  );
}

function Made({ o, to }: { o: Output; to: string }) {
  return (
    <>
      <Link to={to} className="rounded text-text underline decoration-line/30 underline-offset-2 hover:decoration-current">{flowName(o.flow)}</Link>
      {o.actor && ` for ${o.actor}`}
    </>
  );
}

/** What was delivered, newest first, a day at a time. */
export function Feed({ rows }: { rows: readonly Output[] }) {
  return (
    <div>
      {byDay(rows, Date.now(), new Date().getTimezoneOffset()).map((day) => (
        <section key={day.key} aria-label={day.name}>
          <h3 className="flex items-baseline gap-2 border-y border-line/[0.08] bg-line/[0.025] px-4 py-2 text-[12.5px] font-medium">
            {day.name}
            <span className="tnum font-normal text-muted">{fmtNum(day.rows.length)}</span>
          </h3>
          <ul>
            {day.rows.map((o, i) => (
              <Delivery key={`${o.run_id} ${i}`} o={o} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
