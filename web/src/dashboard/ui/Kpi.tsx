import { ArrowDown, ArrowRight, ArrowUp } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Change } from '../lib/measure';

export interface KpiProps {
  label: string;
  value: ReactNode;
  change?: Change | undefined;
  /** Which way is good. Spending more is neither: it may be more work done. */
  good?: 'up' | 'down';
  /** What the change is measured against. */
  against?: string;
  note?: ReactNode;
}

const ICON = { up: ArrowUp, down: ArrowDown, flat: ArrowRight };

export function Kpi({ label, value, change, good, against, note }: KpiProps) {
  const Icon = change && ICON[change.dir];
  const tone = !change || change.dir === 'flat' || !good ? 'text-muted' : change.dir === good ? 'text-ok' : 'text-bad';
  return (
    <div className="min-w-0 bg-panel px-4 py-3.5">
      <dt className="text-[12.5px] text-muted">{label}</dt>
      <dd className="tnum mt-1 text-[24px] font-semibold leading-tight tracking-tight">{value}</dd>
      <dd className="mt-1 min-h-[18px] text-[12px] text-muted">
        {change && Icon && (
          <span className={`tnum mr-1.5 inline-flex items-center gap-0.5 font-medium ${tone}`}>
            <Icon aria-hidden className="h-3 w-3" />
            <span className="sr-only">{change.dir === 'up' ? 'up' : change.dir === 'down' ? 'down' : 'unchanged'}</span>
            {change.pct}%
          </span>
        )}
        {change ? against : note}
      </dd>
    </div>
  );
}

/** One surface divided by hairlines, rather than a card for every number. */
export function KpiRow({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line/[0.08] bg-line/[0.08] md:grid-cols-3 xl:grid-cols-6">{children}</dl>;
}
