import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ruleLabel } from '../../lib/cwe';
import { fmtAgo, fmtNum, fmtWhen } from '../../lib/format';
import { RankBars } from '../charts/RankBars';
import { useApi } from '../hooks/useApi';
import { useView } from '../hooks/useView';
import { FilterBar } from '../shell/FilterBar';
import { Page } from '../shell/Page';
import type { Finding, Page as PageOf } from '../types';
import { SeverityBadge, severityLabel } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Export } from '../ui/Export';
import { Pager } from '../ui/Pager';
import { Empty, Panel, Shown } from '../ui/Panel';
import { Segmented } from '../ui/Segmented';
import { Table, type Column } from '../ui/Table';
import { FindingSheet } from './FindingSheet';

const SIZE = 50;
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
const TOP = 6;

interface Count {
  key: string;
  n: number;
}

/** The address of this same page with one thing changed. */
function useHere(): (changes: Record<string, string>) => string {
  const [search] = useSearchParams();
  return (changes) => {
    const next = new URLSearchParams(search);
    if (!('finding' in changes)) next.delete('page');
    for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k);
    return `?${next.toString()}`;
  };
}

function Top({ title, by, name, chosen }: { title: string; by: 'category' | 'file'; name: (key: string) => string; chosen: Record<string, string> }) {
  const { query } = useView();
  const here = useHere();
  // Its own filter is left out, or choosing one rule would hide all the others.
  const { [by]: _own, ...others } = chosen;
  const groups = useApi<Count[]>('findings/groups', { ...query, ...others, by });
  return (
    <Panel title={title}>
      <Shown of={groups} isEmpty={(g) => g.length === 0} empty={<Empty title="Nothing here" />}>
        {(g) => <RankBars rows={g.slice(0, TOP).map((c) => ({ key: c.key, name: name(c.key), value: c.n, shown: fmtNum(c.n), to: here({ [by]: chosen[by] === c.key ? '' : c.key }) }))} />}
      </Shown>
    </Panel>
  );
}

export function Findings() {
  const { query, get, set, page } = useView();
  const here = useHere();
  const chosen: Record<string, string> = Object.fromEntries(['severity', 'category', 'file', 'fresh'].map((k) => [k, get(k)] as const).filter(([, v]) => v));
  const { severity: _severity, ...rest } = chosen;
  const sort = get('sort') === 'newest' ? 'newest' : 'severity';
  const counts = useApi<Count[]>('findings/groups', { ...query, ...rest, by: 'severity' });
  const list = useApi<PageOf<Finding>>('findings/search', { ...query, ...chosen, sort, limit: SIZE, offset: (page - 1) * SIZE });
  const open = get('finding');
  const close = useCallback(() => set({ finding: '', page: page > 1 ? String(page) : '' }), [set, page]);

  const columns: Array<Column<Finding>> = [
    { key: 'severity', head: 'Severity', cell: (f) => <SeverityBadge severity={f.severity} /> },
    {
      key: 'title',
      head: 'Finding',
      cell: (f) => (
        <div className="max-w-[190px] sm:max-w-[420px]">
          <Link to={here({ finding: f.id })} replace className="row-link block truncate font-medium">{f.title}</Link>
          <code className="mt-0.5 block truncate font-mono text-[12px] text-muted">{f.file}{f.line ? `:${f.line}` : ''}</code>
        </div>
      ),
    },
    { key: 'rule', head: 'Rule', from: 'xl', cell: (f) => <span className="text-muted">{ruleLabel(f.category)}</span> },
    { key: 'where', head: 'Repository', from: 'md', cell: (f) => <span className="text-muted">{f.owner}/{f.repo}{f.pr_number ? ` #${f.pr_number}` : ''}</span> },
    { key: 'fix', head: 'Fix', from: 'lg', cell: (f) => (f.has_fix ? 'Suggested' : <span className="text-faint">–</span>) },
    { key: 'when', head: 'Found', align: 'right', from: 'sm', cell: (f) => <time dateTime={new Date(f.started_at).toISOString()} title={fmtWhen(f.started_at)} className="text-muted">{fmtAgo(f.started_at)}</time> },
  ];
  const narrowed = ['category', 'file'].filter((k) => chosen[k]);

  return (
    <Page title="Findings" action={<Export of="findings" query={{ ...query, ...chosen }} />} filters={<FilterBar search="Title, file, rule, repository, #123" />}>
      <ul aria-label="By severity" className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line/[0.08] bg-line/[0.08] sm:grid-cols-5">
        {SEVERITIES.map((s) => (
          <li key={s} className="bg-panel last:col-span-2 sm:last:col-span-1">
            <button type="button" aria-pressed={chosen.severity === s} onClick={() => set({ severity: chosen.severity === s ? '' : s })} className={`w-full px-4 py-3 text-left transition-colors hover:bg-line/[0.05] ${chosen.severity === s ? 'bg-line/[0.09]' : ''}`}>
              <SeverityBadge severity={s} />
              <span className="tnum mt-1 block text-[22px] font-semibold leading-tight">{counts.data ? fmtNum(counts.data.find((c) => c.key === s)?.n ?? 0) : '–'}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="grid gap-4 lg:grid-cols-2">
        <Top title="What keeps coming back" by="category" name={ruleLabel} chosen={chosen} />
        <Top title="Where it lands" by="file" name={String} chosen={chosen} />
      </div>
      <Panel
        title={list.data ? `${fmtNum(list.data.total)} ${chosen.severity ? `${severityLabel(chosen.severity).toLowerCase()} ` : ''}${list.data.total === 1 ? 'finding' : 'findings'}` : 'Findings'}
        note={narrowed.length ? narrowed.map((k) => (k === 'category' ? ruleLabel(chosen[k]) : chosen[k])).join(', ') : undefined}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {Object.keys(chosen).length > 0 && <Button look="bare" onClick={() => set({ severity: '', category: '', file: '', fresh: '' })}>Clear</Button>}
            <Button aria-pressed={Boolean(chosen.fresh)} className={chosen.fresh ? '!border-accent/60' : ''} onClick={() => set({ fresh: chosen.fresh ? '' : '1' })}>New only</Button>
            <Segmented label="Order" options={[{ value: 'severity', label: 'Worst first' }, { value: 'newest', label: 'Newest' }]} value={sort} onChange={(v) => set({ sort: v === 'newest' ? v : '' })} />
          </div>
        }
        flush
      >
        <Shown of={list} lines={12} isEmpty={(l) => l.total === 0} empty={<Empty title="No findings match">Reviews and audits report here.</Empty>}>
          {(l) => (
            <>
              <Table label="Findings" columns={columns} rows={l.rows} rowKey={(f) => f.id} isSelected={(f) => f.id === open} />
              <Pager page={page} size={SIZE} total={l.total} onPage={(p) => set({ page: p > 1 ? String(p) : '' })} />
            </>
          )}
        </Shown>
      </Panel>
      {open && <FindingSheet id={open} onClose={close} />}
    </Page>
  );
}
