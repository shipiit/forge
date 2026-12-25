import { RotateCw } from 'lucide-react';
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { fmtAgo } from '../../lib/format';
import { RefreshContext } from '../hooks/refresh';
import { Button } from '../ui/Button';

function Updated() {
  const { at, refresh } = useContext(RefreshContext);
  const [, again] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => again((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className="flex items-center gap-1 text-[12.5px] text-faint">
      <span className="hidden sm:inline">Updated {fmtAgo(at)}</span>
      <Button icon look="bare" aria-label="Refresh" title="Refresh" onClick={refresh}>
        <RotateCw aria-hidden className="h-3.5 w-3.5" />
      </Button>
    </span>
  );
}

export function Page({ title, before, action, filters, children }: { title: ReactNode; before?: ReactNode; action?: ReactNode; filters?: ReactNode; children: ReactNode }) {
  useEffect(() => {
    if (typeof title === 'string') document.title = `${title} · ShipIT Forge`;
  }, [title]);
  return (
    <div className="mx-auto grid w-full max-w-[1320px] gap-4 px-4 py-5 sm:px-6">
      <header className="flex min-h-8 flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          {before}
          <h1 className="text-[20px] font-semibold tracking-tight">{title}</h1>
        </div>
        {action}
        <Updated />
      </header>
      {filters}
      {children}
    </div>
  );
}
