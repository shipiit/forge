/**
 * What is being looked at, kept in the address.
 *
 * Going from the overview to the run log must not drop the range somebody
 * chose, and a filtered view should be a link they can send.
 */
export interface Filters {
  /** How far back. 0 is everything. */
  days: number;
  repo: string;
  flow: string;
  model: string;
  status: string;
  actor: string;
  trigger: string;
  q: string;
}

export const DEFAULTS: Filters = { days: 30, repo: '', flow: '', model: '', status: '', actor: '', trigger: '', q: '' };
export const TEXT_FILTERS = ['repo', 'flow', 'model', 'status', 'actor', 'trigger', 'q'] as const;
export type TextFilter = (typeof TEXT_FILTERS)[number];

export function readFilters(search: URLSearchParams): Filters {
  const days = Number(search.get('days') ?? DEFAULTS.days);
  const filters = { ...DEFAULTS, days: Number.isInteger(days) && days >= 0 ? days : DEFAULTS.days };
  for (const key of TEXT_FILTERS) filters[key] = search.get(key) ?? '';
  return filters;
}

/** The address for these filters. Keeps what else the page keeps there, but not the page number: the list is a different one. */
export function withFilters(search: URLSearchParams, filters: Filters): URLSearchParams {
  const next = new URLSearchParams(search);
  next.delete('page');
  const set = (key: string, value: string) => (value ? next.set(key, value) : next.delete(key));
  set('days', filters.days === DEFAULTS.days ? '' : String(filters.days));
  for (const key of TEXT_FILTERS) set(key, filters[key]);
  return next;
}

export const clearFilter = (filters: Filters, key: TextFilter): Filters => ({ ...filters, [key]: '' });

/** Only the filters, to carry them from one page to another. */
export const filterSearch = (search: URLSearchParams): string => {
  const out = withFilters(new URLSearchParams(), readFilters(search)).toString();
  return out ? `?${out}` : '';
};

export type Query = Record<string, string | number>;

/** For the server. `timezoneOffset` is what `Date.getTimezoneOffset()` gives: minutes behind UTC. */
export function apiQuery(filters: Filters, timezoneOffset = new Date().getTimezoneOffset()): Query {
  const query: Query = { days: filters.days };
  for (const key of TEXT_FILTERS) if (filters[key]) query[key] = filters[key];
  if (timezoneOffset) query.tz = -timezoneOffset;
  return query;
}
