import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiQuery, readFilters, withFilters, type Filters, type Query } from '../lib/filters';

export interface View {
  filters: Filters;
  /** The filters as the server takes them. */
  query: Query;
  setFilters: (next: Partial<Filters>) => void;
  /** Something only this page keeps in the address, such as the sort order. */
  get: (key: string) => string;
  /** An empty value removes it. Any change but the page number goes back to the first page. */
  set: (changes: Record<string, string>) => void;
  page: number;
}

export function useView(): View {
  const [search, setSearch] = useSearchParams();
  const filters = useMemo(() => readFilters(search), [search]);
  const setFilters = useCallback(
    (next: Partial<Filters>) => setSearch((s) => withFilters(s, { ...readFilters(s), ...next }), { replace: true }),
    [setSearch],
  );
  const set = useCallback(
    (changes: Record<string, string>) =>
      setSearch(
        (s) => {
          const next = new URLSearchParams(s);
          if (!('page' in changes)) next.delete('page');
          for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k);
          return next;
        },
        { replace: true },
      ),
    [setSearch],
  );
  return {
    filters,
    query: useMemo(() => apiQuery(filters), [filters]),
    setFilters,
    get: (key) => search.get(key) ?? '',
    set,
    page: Math.max(1, Math.trunc(Number(search.get('page'))) || 1),
  };
}
