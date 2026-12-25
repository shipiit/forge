import type { Query } from '../lib/filters';
import { useApi } from './useApi';
import { useView } from './useView';

/** The same question about the period just before, and what to call that. Everything has nothing before it. */
export function useBefore<T>(path: string, query: Query): { before: T | undefined; against: string } {
  const { days } = useView().filters;
  const { data } = useApi<T>(days ? path : null, { ...query, shift: days });
  return { before: days ? data : undefined, against: `vs prior ${days === 1 ? '24 hours' : `${days} days`}` };
}
