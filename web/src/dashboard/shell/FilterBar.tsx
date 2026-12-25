import { Search, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { shortModel } from '../../lib/format';
import { useApi } from '../hooks/useApi';
import { useView } from '../hooks/useView';
import { clearFilter, DEFAULTS, TEXT_FILTERS, type TextFilter } from '../lib/filters';
import { flowName } from '../lib/names';
import type { Facets } from '../types';
import { StatusIcon } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Segmented } from '../ui/Segmented';
import { Select } from '../ui/Select';

const RANGES = [
  { value: 1, label: '24h' },
  { value: 7, label: '7d' },
  { value: 30, label: '30d' },
  { value: 90, label: '90d' },
  { value: 0, label: 'All' },
];

const LABELS: Record<TextFilter, string> = { repo: 'Repository', flow: 'Work', model: 'Model', status: 'Status', actor: 'Person', trigger: 'Trigger', q: 'Search' };
const STATUS: Record<string, string> = { ok: 'Succeeded', failed: 'Failed', skipped: 'Skipped', running: 'Running' };

const named = (key: TextFilter, value: string): string => (key === 'flow' ? flowName(value) : key === 'model' ? shortModel(value) : key === 'status' ? (STATUS[value] ?? value) : value);

const ALL: Partial<Record<TextFilter, string>> = { repo: 'All repositories', flow: 'All work', model: 'All models', status: 'Any status' };

function Choose({ filter, options }: { filter: TextFilter; options: readonly string[] }) {
  const { filters, setFilters } = useView();
  const value = filters[filter];
  // What is in the address may have no runs any more. It is still what is being filtered by.
  const values = [...new Set([...options, ...(value ? [value] : [])])];
  return (
    <Select
      label={LABELS[filter]}
      all={ALL[filter] ?? 'All'}
      value={value}
      options={values.map((o) => ({ value: o, name: named(filter, o), ...(filter === 'status' ? { icon: <StatusIcon status={o} /> } : {}) }))}
      onChange={(v) => setFilters({ [filter]: v })}
    />
  );
}

function SearchBox({ placeholder }: { placeholder: string }) {
  const { filters, setFilters } = useView();
  const [typed, setTyped] = useState(filters.q);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => setTyped(filters.q), [filters.q]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <label className="relative min-w-[180px] flex-1 sm:max-w-[280px]">
      <span className="sr-only">Search</span>
      <Search aria-hidden className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-faint" />
      <input
        type="search"
        value={typed}
        placeholder={placeholder}
        onChange={(e) => {
          const q = e.target.value;
          setTyped(q);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setFilters({ q: q.trim() }), 250);
        }}
        className="h-8 w-full rounded-lg border border-line/[0.12] bg-panel pl-8 pr-2 text-[13px] placeholder:text-faint hover:border-line/25"
      />
    </label>
  );
}

export function FilterBar({ search = 'Repository, person, error, #123' }: { search?: string }) {
  const facets = useApi<Facets>('facets').data;
  const { filters, setFilters } = useView();
  const [open, setOpen] = useState(false);
  const active = TEXT_FILTERS.filter((k) => filters[k]);
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Time range" options={RANGES} value={filters.days} onChange={(days) => setFilters({ days })} />
        <SearchBox placeholder={search} />
        <Button className="md:hidden" aria-expanded={open} onClick={() => setOpen(!open)}>
          <SlidersHorizontal aria-hidden className="h-3.5 w-3.5" /> Filters
        </Button>
        <div className={`${open ? 'flex' : 'hidden'} w-full flex-wrap gap-2 md:flex md:w-auto`}>
          <Choose filter="repo" options={facets?.repos ?? []} />
          <Choose filter="flow" options={facets?.flows ?? []} />
          <Choose filter="model" options={facets?.models ?? []} />
          <Choose filter="status" options={facets?.statuses ?? []} />
        </div>
      </div>
      {active.length > 0 && (
        <ul aria-label="Active filters" className="flex flex-wrap items-center gap-1.5">
          {active.map((k) => (
            <li key={k}>
              <button type="button" onClick={() => setFilters(clearFilter(filters, k))} aria-label={`Remove filter ${LABELS[k]}: ${named(k, filters[k])}`} className="inline-flex h-7 max-w-[280px] items-center gap-1.5 rounded-md bg-line/[0.08] px-2 text-[12.5px] transition-colors hover:bg-line/[0.13]">
                <span className="text-muted">{LABELS[k]}</span>
                <span className="truncate">{named(k, filters[k])}</span>
                <X aria-hidden className="h-3 w-3 shrink-0 text-muted" />
              </button>
            </li>
          ))}
          <li>
            <Button look="bare" className="h-7" onClick={() => setFilters({ ...DEFAULTS, days: filters.days })}>
              Clear all
            </Button>
          </li>
        </ul>
      )}
    </div>
  );
}
