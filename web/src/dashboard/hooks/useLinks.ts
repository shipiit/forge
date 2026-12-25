import { createContext, useContext } from 'react';
import { useSearchParams } from 'react-router-dom';
import { filterSearch } from '../lib/filters';

/** Where the dashboard starts: `` when the agent serves it, `/dashboard` on our site. */
export const RootContext = createContext('');

/** Addresses inside the dashboard. `extra` is added to the filters, which come along. */
export function useLinks(): (path: string, extra?: Record<string, string>) => string {
  const root = useContext(RootContext);
  const [search] = useSearchParams();
  return (path, extra) => {
    const params = new URLSearchParams(filterSearch(search));
    for (const [k, v] of Object.entries(extra ?? {})) v ? params.set(k, v) : params.delete(k);
    const query = params.toString();
    return `${root}${path}${query ? `?${query}` : ''}`;
  };
}
