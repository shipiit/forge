import { AlertTriangle, RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Loaded } from '../hooks/useApi';
import { Button } from './Button';

export function Panel({ title, note, action, children, flush = false }: { title?: string; note?: ReactNode; action?: ReactNode; children: ReactNode; /** For tables, which bring their own spacing. */ flush?: boolean }) {
  return (
    <section className="min-w-0 rounded-xl border border-line/[0.08] bg-panel">
      {(title || action) && (
        <header className="flex min-h-[52px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
          <div className="min-w-0 flex-1">
            {title && <h2 className="text-[14px] font-semibold">{title}</h2>}
            {note && <p className="mt-0.5 text-[12.5px] text-muted">{note}</p>}
          </div>
          {action}
        </header>
      )}
      <div className={flush ? '' : `px-4 pb-4 ${title || action ? '' : 'pt-4'}`}>{children}</div>
    </section>
  );
}

export function Skeleton({ lines = 4 }: { lines?: number }) {
  return (
    <div role="status" aria-label="Loading" className="grid gap-3 px-4 py-4">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="fd-pulse h-4 rounded bg-line/[0.07]" />
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="grid justify-items-center gap-2 px-4 py-10 text-center">
      <p className="text-[13.5px] font-medium">{title}</p>
      {children && <div className="max-w-sm text-[13px] text-muted">{children}</div>}
    </div>
  );
}

export function Problem({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-4 text-[13px]">
      <AlertTriangle aria-hidden className="h-4 w-4 shrink-0 text-bad" />
      <span className="flex-1">{message}</span>
      {onRetry && (
        <Button onClick={onRetry}>
          <RotateCw aria-hidden className="h-3.5 w-3.5" /> Try again
        </Button>
      )}
    </div>
  );
}

/** Loading, failed, empty, out of date or there: every panel goes through all five the same way. */
export function Shown<T>({ of, empty, isEmpty, lines, children }: { of: Loaded<T>; empty?: ReactNode; isEmpty?: (data: T) => boolean; lines?: number; children: (data: T) => ReactNode }) {
  if (of.data === undefined) return of.error ? <Problem message={of.error} onRetry={of.retry} /> : <Skeleton {...(lines ? { lines } : {})} />;
  return (
    <>
      {of.stale && <Problem message={`Not up to date. ${of.error}`} onRetry={of.retry} />}
      {isEmpty?.(of.data) ? empty : children(of.data)}
    </>
  );
}
