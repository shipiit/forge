import { useState } from 'react';
import { Link } from 'react-router-dom';
import { fmtAgo, fmtMs, fmtNum, fmtPct, fmtUsd, shortModel } from '../../lib/format';
import { RankBars } from '../charts/RankBars';
import { useApi } from '../hooks/useApi';
import { useBefore } from '../hooks/useBefore';
import { useLinks } from '../hooks/useLinks';
import { useView } from '../hooks/useView';
import { cacheShare, change, successRate } from '../lib/measure';
import { flowName, outputName } from '../lib/names';
import { FilterBar } from '../shell/FilterBar';
import { Page } from '../shell/Page';
import type { Group, Output, Page as PageOf, Run, Summary } from '../types';
import { Tag } from '../ui/Badge';
import { Kpi, KpiRow } from '../ui/Kpi';
import { Empty, Panel, Shown } from '../ui/Panel';
import { Segmented } from '../ui/Segmented';
import { AttentionPanel } from './AttentionPanel';
import { RunsTable } from './RunsTable';
import { TimeChart } from './TimeChart';

function Headline() {
  const { query } = useView();
  const now = useApi<Summary>('summary', query);
  const { before: previous, against } = useBefore<Summary>('summary', query);
  return (
    <Shown of={now} lines={2}>
      {(s) => {
        const rate = successRate(s);
        const perRun = (x: Summary | undefined) => (x?.runs ? x.usd / x.runs : undefined);
        const cached = cacheShare(s);
        return (
          <KpiRow>
            <Kpi label="Spend" value={fmtUsd(s.usd)} change={change(s.usd, previous?.usd)} against={against} note={`${fmtUsd(s.saved)} saved by caching`} />
            <Kpi label="Runs" value={fmtNum(s.runs)} change={change(s.runs, previous?.runs)} against={against} note={`${fmtNum(s.skipped)} skipped`} />
            <Kpi label="Success rate" value={rate === undefined ? '–' : fmtPct(rate * 100)} change={change(rate, previous && successRate(previous))} good="up" against={against} note={`${fmtNum(s.failed)} failed`} />
            <Kpi label="Cost per run" value={fmtUsd(perRun(s) ?? 0)} change={change(perRun(s), perRun(previous))} good="down" against={against} note="on average" />
            <Kpi label="Typical time" value={fmtMs(s.medianMs)} change={change(s.medianMs, previous?.medianMs)} good="down" against={against} note={`slowest 5% over ${fmtMs(s.p95Ms)}`} />
            <Kpi label="Read from cache" value={cached === undefined ? '–' : fmtPct(cached * 100)} note={`saved ${fmtUsd(s.saved)}`} />
          </KpiRow>
        );
      }}
    </Shown>
  );
}

const SPLITS = [
  { value: 'flow', label: 'Work' },
  { value: 'model', label: 'Model' },
  { value: 'repository', label: 'Repository' },
] as const;
type Split = (typeof SPLITS)[number]['value'];
const SHOWN = 6;

function WhereItGoes() {
  const { query } = useView();
  const link = useLinks();
  const [by, setBy] = useState<Split>('flow');
  const groups = useApi<Group[]>('breakdown', { ...query, by });
  const name = by === 'flow' ? flowName : by === 'model' ? shortModel : String;
  return (
    <Panel title="Where the money goes" action={<Segmented label="Split by" options={SPLITS} value={by} onChange={setBy} />}>
      <Shown of={groups} isEmpty={(g) => g.length === 0} empty={<Empty title="Nothing in this range" />}>
        {(all) => {
          const rest = all.slice(SHOWN);
          return (
            <RankBars
              rows={[
                ...all.slice(0, SHOWN).map((g) => ({ key: g.key, name: name(g.key), value: g.usd, shown: fmtUsd(g.usd), to: link('/spend', { by, [by === 'repository' ? 'repo' : by]: g.key }) })),
                ...(rest.length ? [{ key: 'rest', name: `${rest.length} more`, value: rest.reduce((n, g) => n + g.usd, 0), shown: fmtUsd(rest.reduce((n, g) => n + g.usd, 0)), to: link('/spend', { by }) }] : []),
              ]}
            />
          );
        }}
      </Shown>
    </Panel>
  );
}

const More = ({ to, children }: { to: string; children: string }) => <Link to={to} className="rounded text-[13px] text-muted hover:text-text hover:underline">{children}</Link>;

function JustDelivered() {
  const { query } = useView();
  const link = useLinks();
  const outputs = useApi<PageOf<Output>>('outputs/search', { ...query, limit: 6 });
  return (
    <Panel title="Just delivered" action={<More to={link('/delivered')}>See all</More>} flush>
      <Shown of={outputs} isEmpty={(o) => o.total === 0} empty={<Empty title="Nothing delivered in this range" />}>
        {(page) => (
          <ul className="border-t border-line/[0.08]">
            {page.rows.map((o, i) => (
              <li key={`${o.run_id}-${i}`} className="relative flex items-center gap-3 border-b border-line/[0.06] px-4 py-2.5 last:border-0 hover:bg-line/[0.035]">
                <div className="min-w-0 flex-1">
                  <Link to={link(`/runs/${o.run_id}`)} className="row-link block truncate text-[13.5px]">{o.title ?? o.ref ?? outputName(o.kind)}</Link>
                  <p className="mt-0.5 truncate text-[12.5px] text-muted">{o.owner}/{o.repo}, {fmtAgo(o.created_at)}</p>
                </div>
                <Tag>{outputName(o.kind)}</Tag>
              </li>
            ))}
          </ul>
        )}
      </Shown>
    </Panel>
  );
}

const RESULTS = { ok: 'Succeeded', failed: 'Failed', skipped: 'Skipped', running: 'Running' };

export function Overview() {
  const { query } = useView();
  const link = useLinks();
  const runs = useApi<PageOf<Run>>('runs/search', { ...query, limit: 8 });
  return (
    <Page title="Overview" filters={<FilterBar />}>
      <Headline />
      <AttentionPanel />
      <div className="grid gap-4 lg:grid-cols-2">
        <TimeChart title="Spend" measure="usd" name={String} format={fmtUsd} />
        <TimeChart title="Runs" measure="runs" by="status" name={(k) => Object.entries(RESULTS).find(([s]) => s === k)?.[1] ?? k} format={fmtNum} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <WhereItGoes />
        <JustDelivered />
      </div>
      <Panel title="Latest runs" action={<More to={link('/runs')}>See all</More>} flush>
        <Shown of={runs} lines={8} isEmpty={(r) => r.total === 0} empty={<Empty title="No runs in this range">Runs appear here once the agent records them. Set FORGE_USAGE_DB where it runs.</Empty>}>
          {(page) => <RunsTable rows={page.rows} />}
        </Shown>
      </Panel>
    </Page>
  );
}
