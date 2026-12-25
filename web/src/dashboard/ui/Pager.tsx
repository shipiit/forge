import { ChevronLeft, ChevronRight } from 'lucide-react';
import { fmtNum } from '../../lib/format';
import { Button } from './Button';

export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (page: number) => void }) {
  if (total <= size && page === 1) return null;
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <nav aria-label="Pages" className="flex items-center gap-2 border-t border-line/[0.08] px-4 py-2.5 text-[12.5px] text-muted">
      <span className="tnum flex-1">
        {fmtNum(Math.min(total, (page - 1) * size + 1))}–{fmtNum(Math.min(total, page * size))} of {fmtNum(total)}
      </span>
      <Button icon look="bare" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        <ChevronLeft aria-hidden className="h-4 w-4" />
      </Button>
      <span className="tnum">
        {page} / {pages}
      </span>
      <Button icon look="bare" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        <ChevronRight aria-hidden className="h-4 w-4" />
      </Button>
    </nav>
  );
}
