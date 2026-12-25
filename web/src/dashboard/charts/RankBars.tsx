import { Link } from 'react-router-dom';

export interface Ranked {
  key: string;
  name: string;
  value: number;
  shown: string;
  to?: string;
}

/** Parts of a whole, largest first. Lengths on one line are easier to compare than slices of a ring. */
export function RankBars({ rows }: { rows: readonly Ranked[] }) {
  const max = Math.max(...rows.map((r) => r.value), 0) || 1;
  return (
    <ul className="grid gap-3">
      {rows.map((r) => (
        <li key={r.key} className="group relative">
          <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[13px]">
            {r.to ? (
              <Link to={r.to} title={r.name} className="row-link min-w-0 truncate group-hover:underline">
                {r.name}
              </Link>
            ) : (
              <span title={r.name} className="min-w-0 truncate">{r.name}</span>
            )}
            <span className="tnum shrink-0 text-muted">{r.shown}</span>
          </div>
          <div aria-hidden className="h-1.5 rounded-full bg-line/[0.07]">
            <div className="h-full rounded-full" style={{ width: `${Math.max(1, (r.value / max) * 100)}%`, background: 'rgb(var(--s0))' }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
