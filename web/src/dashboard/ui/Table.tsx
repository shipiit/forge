import { ArrowDown, ArrowUp } from 'lucide-react';
import type { ReactNode } from 'react';

export interface Column<T> {
  key: string;
  head: string;
  cell: (row: T) => ReactNode;
  align?: 'right';
  /** What the server calls this order. A column without one cannot be sorted by. */
  sort?: string;
  /** Leave the column out below this width. The row's own page has everything. */
  from?: 'sm' | 'md' | 'lg' | 'xl';
}

const FROM = { sm: 'hidden sm:table-cell', md: 'hidden md:table-cell', lg: 'hidden lg:table-cell', xl: 'hidden xl:table-cell' };

export interface Sorting {
  by: string;
  dir: 'asc' | 'desc';
  onSort: (by: string, dir: 'asc' | 'desc') => void;
}

export function Table<T>({ label, columns, rows, rowKey, sorting, isSelected }: { label: string; columns: ReadonlyArray<Column<T>>; rows: readonly T[]; rowKey: (row: T, i: number) => string; sorting?: Sorting; isSelected?: (row: T) => boolean }) {
  const place = (c: Column<T>) => `${c.align === 'right' ? 'text-right' : 'text-left'} ${c.from ? FROM[c.from] : ''}`;
  return (
    <div className="overflow-x-auto">
      <table aria-label={label} className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-y border-line/[0.08] text-[12px] text-muted">
            {columns.map((c) => {
              const on = sorting !== undefined && c.sort === sorting.by;
              return (
                <th key={c.key} scope="col" aria-sort={on ? (sorting.dir === 'asc' ? 'ascending' : 'descending') : undefined} className={`whitespace-nowrap px-3 py-2 font-medium first:pl-4 last:pr-4 ${place(c)}`}>
                  {c.sort && sorting ? (
                    <button type="button" onClick={() => sorting.onSort(c.sort ?? '', on && sorting.dir === 'desc' ? 'asc' : 'desc')} className={`inline-flex items-center gap-1 rounded hover:text-text ${on ? 'text-text' : ''}`}>
                      {c.head}
                      {on && (sorting.dir === 'asc' ? <ArrowUp aria-hidden className="h-3 w-3" /> : <ArrowDown aria-hidden className="h-3 w-3" />)}
                    </button>
                  ) : (
                    c.head
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={rowKey(row, i)} className={`relative border-b border-line/[0.06] transition-colors last:border-0 hover:bg-line/[0.035] ${isSelected?.(row) ? 'bg-line/[0.06]' : ''}`}>
              {columns.map((c) => (
                <td key={c.key} className={`px-3 py-2.5 align-middle first:pl-4 last:pr-4 ${c.align === 'right' ? 'tnum whitespace-nowrap' : ''} ${place(c)}`}>
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
