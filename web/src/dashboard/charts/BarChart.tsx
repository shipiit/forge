import { useState, type KeyboardEvent } from 'react';
import { niceMax, type Series } from '../lib/series';
import { useWidth } from './useWidth';

export interface DrawnSeries extends Series {
  name: string;
  color: string;
}

const LEFT = 44;
const BOTTOM = 22;
const TOP = 8;
/** Room for a date, so the last one is not cut off. */
const LABEL = 44;

/** `2026-06-15` as Jun 15, `2026-06-15T09` as 9 AM. Buckets are already in the reader's time. */
export function bucketName(bucket: string, full = false): string {
  const hourly = bucket.length > 10;
  const at = new Date(hourly ? `${bucket}:00:00Z` : `${bucket}T00:00:00Z`);
  const day = { month: 'short', day: 'numeric', timeZone: 'UTC' } as const;
  if (!hourly) return at.toLocaleString('en-US', full ? { weekday: 'short', ...day } : day);
  return at.toLocaleString('en-US', { hour: 'numeric', timeZone: 'UTC', ...(full ? day : {}) });
}

/**
 * Amounts over time, stacked by who they belong to.
 *
 * One scale, starting at zero, and a bar for every bucket, so the height of a
 * bar is the amount. Pointing at a bar, or the arrow keys, says what is in it.
 */
export function BarChart({ label, buckets, series, format, counted = false, height = 200 }: { label: string; buckets: readonly string[]; series: readonly DrawnSeries[]; format: (n: number) => string; /** Whole things, so no half of one on the axis. */ counted?: boolean; height?: number }) {
  const [ref, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);

  const totals = buckets.map((_, i) => series.reduce((n, s) => n + (s.values[i] ?? 0), 0));
  const top = niceMax(Math.max(0, ...totals), counted);
  const plot = { w: Math.max(0, width - LEFT), h: height - BOTTOM - TOP };
  const step = plot.w / Math.max(1, buckets.length);
  const bar = Math.max(1, Math.min(28, step - 2));
  const y = (v: number) => TOP + plot.h * (1 - v / top);
  const every = Math.max(1, Math.ceil(buckets.length / Math.max(1, Math.floor(plot.w / 72))));

  const onKeyDown = (e: KeyboardEvent) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (move === undefined) return;
    e.preventDefault();
    setAt((i) => Math.min(buckets.length - 1, Math.max(0, (i ?? (move > 0 ? -1 : buckets.length)) + move)));
  };

  const seen = at === null ? undefined : buckets[at];
  return (
    <div ref={ref} className="relative">
      <div role="group" aria-label={`${label}. Use the arrow keys to read each bar.`} tabIndex={0} onKeyDown={onKeyDown} onBlur={() => setAt(null)} className="rounded">
        {width > 0 && (
          <svg width={width} height={height} aria-hidden onPointerLeave={() => setAt(null)} className="block">
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <line x1={LEFT} x2={width} y1={y(top * f)} y2={y(top * f)} stroke="rgb(var(--line))" strokeOpacity={f ? 0.07 : 0.18} />
                <text x={LEFT - 8} y={y(top * f)} dy="0.32em" textAnchor="end" className="tnum fill-faint text-[11px]">
                  {format(top * f)}
                </text>
              </g>
            ))}
            {buckets.map((b, i) => {
              const x = LEFT + i * step;
              let base = 0;
              return (
                <g key={b}>
                  {at === i && <rect x={x} y={TOP} width={step} height={plot.h} fill="rgb(var(--line))" fillOpacity={0.06} />}
                  {series.map((s) => {
                    const v = s.values[i] ?? 0;
                    if (v <= 0) return null;
                    const h = (plot.h * v) / top;
                    const rect = <rect key={s.key} x={x + (step - bar) / 2} y={y(base + v)} width={bar} height={Math.max(1, h - (base > 0 && h > 3 ? 1.5 : 0))} rx={Math.min(2, bar / 3)} fill={s.color} />;
                    base += v;
                    return rect;
                  })}
                  {i % every === 0 && (
                    <text x={Math.min(x + step / 2, width - LABEL / 2)} y={height - 6} textAnchor="middle" className="fill-faint text-[11px]">
                      {bucketName(b)}
                    </text>
                  )}
                  <rect x={x} y={0} width={step} height={height} fill="transparent" onPointerEnter={() => setAt(i)} />
                </g>
              );
            })}
          </svg>
        )}
        {width === 0 && <div className="h-[200px]" />}
      </div>

      {at !== null && seen && (
        <div
          role="status"
          className="pointer-events-none absolute top-0 z-10 min-w-[150px] rounded-lg border border-line/[0.14] bg-panelStrong px-3 py-2 text-[12.5px]"
          style={LEFT + at * step > width / 2 ? { right: width - (LEFT + at * step) + 6 } : { left: LEFT + (at + 1) * step + 6 }}
        >
          <div className="mb-1 flex justify-between gap-4 font-medium">
            <span>{bucketName(seen, true)}</span>
            <span className="tnum">{format(totals[at] ?? 0)}</span>
          </div>
          {series.length > 1 &&
            series.map((s) =>
              s.values[at] ? (
                <div key={s.key} className="flex items-center gap-2 text-muted">
                  <i aria-hidden className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
                  <span className="max-w-[180px] flex-1 truncate">{s.name}</span>
                  <span className="tnum text-text">{format(s.values[at] ?? 0)}</span>
                </div>
              ) : null,
            )}
        </div>
      )}
      {/* A table takes the height it needs whatever it is told, so what hides it is around it. */}
      <div className="sr-only">
      <table>
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">When</th>
            {series.map((s) => (
              <th key={s.key} scope="col">{s.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {buckets.map((b, i) =>
            totals[i] ? (
              <tr key={b}>
                <th scope="row">{bucketName(b, true)}</th>
                {series.map((s) => (
                  <td key={s.key}>{format(s.values[i] ?? 0)}</td>
                ))}
              </tr>
            ) : null,
          )}
        </tbody>
      </table>
      </div>
    </div>
  );
}

export function Legend({ series, format }: { series: readonly DrawnSeries[]; format?: (n: number) => string }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[12.5px] text-muted">
      {series.map((s) => (
        <li key={s.key} className="inline-flex items-center gap-1.5">
          <i aria-hidden className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
          {s.name}
          {format && <span className="tnum text-text">{format(s.total)}</span>}
        </li>
      ))}
    </ul>
  );
}
