import { Link } from 'react-router-dom';
import { fmtAgo, fmtNum, fmtPct, fmtUsd, shortModel } from '../../lib/format';
import { useApi } from '../hooks/useApi';
import { useLinks } from '../hooks/useLinks';
import { useView } from '../hooks/useView';
import { cacheShare, successRate } from '../lib/measure';
import { flowName } from '../lib/names';
import { FilterBar } from '../shell/FilterBar';
import { Page } from '../shell/Page';
import type { Group, Summary } from '../types';
import { Kpi, KpiRow } from '../ui/Kpi';
import { Empty, Panel, Shown } from '../ui/Panel';
import { Segmented } from '../ui/Segmented';
import { Table, type Column } from '../ui/Table';
import { TimeChart } from './TimeChart';

const DIMENSIONS = [
  { value: 'model', label: 'Model', filter: 'model' },
  { value: 'flow', label: 'Work', filter: 'flow' },
  { value: 'repository', label: 'Repository', filter: 'repo' },
  { value: 'actor', label: 'Person', filter: 'actor' },
  { value: 'trigger', label: 'Trigger', filter: 'trigger' },
  { value: 'skill', label: 'Skill', filter: '' },
] as const;

const nameOf = (by: string) => (key: string) => (key === 'none' ? 'None' : by === 'flow' ? flowName(key) : by === 'model' ? shortModel(key) : key);

function Caching() {
  const { query } = useView();
  const summary = useApi<Summary>('summary', query);
  return (
    <Shown of={summary} lines={2}>
      {(s) => {
        const cached = cacheShare(s);
        return (
          <KpiRow>
            <Kpi label="Spent" value={fmtUsd(s.usd)} note={`over ${fmtNum(s.runs)} runs`} />
            <Kpi label="Without caching" value={fmtUsd(s.usdUncached)} note={s.usdUncached ? `caching took off ${fmtPct((s.saved / s.usdUncached) * 100, 0)}` : undefined} />
            <Kpi label="Read from cache" value={cached === undefined ? '–' : fmtPct(cached * 100)} note={`${fmtNum(s.cacheRead)} tokens`} />
            <Kpi label="Read fresh" value={fmtNum(s.inputTokens)} note="tokens" />
            <Kpi label="Put in cache" value={fmtNum(s.cacheWrite)} note="tokens" />
            <Kpi label="Written" value={fmtNum(s.outputTokens)} note="tokens" />
          </KpiRow>
        );
      }}
    </Shown>
  );
}

export function Spend() {
  const { query, get, set } = useView();
  const link = useLinks();
  const by = DIMENSIONS.find((d) => d.value === get('by')) ?? DIMENSIONS[0];
  const name = nameOf(by.value);
  const groups = useApi<Group[]>('breakdown', { ...query, by: by.value });
  const total = groups.data?.reduce((n, g) => n + g.usd, 0) ?? 0;
  const columns: Array<Column<Group>> = [
    {
      key: 'name',
      head: by.label,
      cell: (g) => (
        <span className="block max-w-[170px] truncate font-medium sm:max-w-[360px]" title={g.key}>
          {by.filter ? <Link to={link('/runs', { [by.filter]: g.key })} className="row-link">{name(g.key)}</Link> : name(g.key)}
        </span>
      ),
    },
    { key: 'usd', head: 'Cost', align: 'right', cell: (g) => fmtUsd(g.usd) },
    { key: 'share', head: 'Share', align: 'right', cell: (g) => <span className="text-muted">{total ? fmtPct((g.usd / total) * 100) : '–'}</span> },
    { key: 'runs', head: 'Runs', align: 'right', from: 'sm', cell: (g) => fmtNum(g.runs) },
    { key: 'each', head: 'Per run', align: 'right', from: 'sm', cell: (g) => fmtUsd(g.usd / g.runs) },
    { key: 'saved', head: 'Saved by caching', align: 'right', from: 'lg', cell: (g) => <span className="text-muted">{fmtUsd(Math.max(0, g.usd_uncached - g.usd))}</span> },
    {
      key: 'success',
      head: 'Success',
      align: 'right',
      from: 'md',
      cell: (g) => {
        const rate = successRate(g);
        return <span className="text-muted">{rate === undefined ? '–' : fmtPct(rate * 100, 0)}</span>;
      },
    },
    { key: 'last', head: 'Last run', align: 'right', from: 'lg', cell: (g) => <span className="text-muted">{fmtAgo(g.last_at)}</span> },
  ];
  return (
    <Page title="Spend" filters={<FilterBar />}>
      <Caching />
      <TimeChart
        key={by.value}
        title={`Spend by ${by.label.toLowerCase()}`}
        action={<Segmented label="Split by" options={DIMENSIONS} value={by.value} onChange={(v) => set({ by: v === 'model' ? '' : v })} />}
        measure="usd"
        by={by.value}
        name={name}
        format={fmtUsd}
        height={260}
      />
      <Panel title="Breakdown" flush>
        <Shown of={groups} lines={6} isEmpty={(g) => g.length === 0} empty={<Empty title="Nothing in this range" />}>
          {(g) => <Table label={`Spend by ${by.label.toLowerCase()}`} columns={columns} rows={g} rowKey={(r) => r.key} />}
        </Shown>
      </Panel>
    </Page>
  );
}
