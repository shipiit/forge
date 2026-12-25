import { TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { fmtAgo, fmtMs, fmtNum, fmtPct } from '../../../lib/format';
import { Spark } from '../../charts/Spark';
import type { Loaded } from '../../hooks/useApi';
import { useView } from '../../hooks/useView';
import { bucketsFor, pivot } from '../../lib/series';
import { aboutTool, failShare, KINDS, OFTEN, sortTools, speedScale, type ToolKind } from '../../lib/tools';
import type { Tool, ToolBucket } from '../../types';
import { Empty, Panel, Shown } from '../../ui/Panel';
import { Segmented } from '../../ui/Segmented';
import { Table, type Column } from '../../ui/Table';
import { ToolIcon } from '../../ui/ToolIcon';

/** From typical to slow, on the scale all tools share. */
function Speed({ tool, at }: { tool: Tool; at: (ms: number) => number }) {
  const from = at(tool.p50_ms ?? 0);
  const to = at(tool.p95_ms ?? 0);
  return (
    <div className="ml-auto w-[150px]">
      <div className="flex justify-between text-[12.5px]">
        <span>{fmtMs(tool.p50_ms)}</span>
        <span className="text-muted">{fmtMs(tool.p95_ms)}</span>
      </div>
      <div aria-hidden className="relative mt-1.5 h-1 rounded-full bg-line/[0.08]">
        <div className="absolute h-full min-w-1 rounded-full" style={{ left: `${Math.min(97, from)}%`, width: `${Math.max(0, to - from)}%`, background: 'rgb(var(--s0))' }} />
      </div>
    </div>
  );
}

export function ToolsTable({ tools, series, chosen, onOpen }: { tools: Loaded<Tool[]>; series: readonly ToolBucket[]; chosen: string; onOpen: (tool: string) => void }) {
  const { get, set, filters } = useView();
  const kind = get('kind');
  const by = get('sort') || 'calls';
  const dir = get('dir') === 'asc' ? 'asc' : 'desc';

  const trends = useMemo(() => {
    const buckets = bucketsFor(series, filters.days, Date.now(), -new Date().getTimezoneOffset());
    const of = (measure: 'calls' | 'errors') => new Map(pivot(series, buckets, measure, Infinity).map((s) => [s.key, s.values]));
    return { calls: of('calls'), errors: of('errors') };
  }, [series, filters.days]);

  const all = tools.data ?? [];
  const at = speedScale(all);
  const calls = Math.max(1, ...all.map((t) => t.calls));
  const counts = new Map<ToolKind, number>();
  for (const t of all) counts.set(aboutTool(t.name).kind, (counts.get(aboutTool(t.name).kind) ?? 0) + 1);
  const kinds = Object.entries(KINDS).flatMap(([value, name]) => {
    const n = [...counts].find(([k]) => k === value)?.[1];
    return n ? [{ value, label: `${name} ${n}` }] : [];
  });

  const columns: Array<Column<Tool>> = [
    {
      key: 'name',
      head: 'Tool',
      sort: 'name',
      cell: (t) => {
        const about = aboutTool(t.name);
        return (
          <div className="flex items-center gap-3">
            <ToolIcon tool={t.name} />
            <div className="min-w-0 max-w-[104px] sm:max-w-[260px]">
              <button type="button" title={t.name} onClick={() => onOpen(t.name)} className="row-link block max-w-full truncate font-mono text-[12.5px] font-medium">{about.name}</button>
              {about.about && <span className="block truncate text-[12px] text-muted">{about.about}</span>}
            </div>
          </div>
        );
      },
    },
    { key: 'trend', head: 'Trend', from: 'xl', cell: (t) => <Spark values={trends.calls.get(t.name) ?? []} bad={trends.errors.get(t.name) ?? []} /> },
    {
      key: 'calls',
      head: 'Calls',
      sort: 'calls',
      align: 'right',
      cell: (t) => (
        <div className="ml-auto w-[52px] sm:w-[72px]">
          {fmtNum(t.calls)}
          <div aria-hidden className="mt-1.5 flex h-1 justify-end rounded-full bg-line/[0.08]">
            <div className="rounded-full" style={{ width: `${(t.calls / calls) * 100}%`, background: 'rgb(var(--s0))' }} />
          </div>
        </div>
      ),
    },
    {
      key: 'errors',
      head: 'Failed',
      sort: 'errors',
      align: 'right',
      cell: (t) => (
        <span className={failShare(t) >= OFTEN ? 'font-medium text-bad' : t.errors ? '' : 'text-faint'}>
          {failShare(t) >= OFTEN && <TriangleAlert role="img" aria-label="Fails often" className="mr-1.5 inline h-3.5 w-3.5 align-[-2px]" />}
          {fmtPct(failShare(t) * 100)}
          <span className="block text-[12px] font-normal text-muted">{t.errors ? `${fmtNum(t.errors)} ${t.errors === 1 ? 'call' : 'calls'}` : 'none'}</span>
        </span>
      ),
    },
    { key: 'speed', head: 'Typical – slowest 5%', sort: 'speed', align: 'right', from: 'md', cell: (t) => <Speed tool={t} at={at} /> },
    { key: 'time', head: 'Time spent', sort: 'time', align: 'right', from: 'lg', cell: (t) => fmtMs(t.total_ms) },
    { key: 'last', head: 'Last used', sort: 'last', align: 'right', from: 'lg', cell: (t) => <span className="text-muted">{fmtAgo(t.last_at)}</span> },
  ];

  return (
    <Panel
      title="Every tool"
      note="Open one to see what it is used for and why it fails. Each step on the speed line is ten times slower."
      action={kinds.length > 1 ? <Segmented label="Kind of tool" options={[{ value: '', label: `All ${all.length}` }, ...kinds]} value={kind} onChange={(v) => set({ kind: v })} /> : undefined}
      flush
    >
      <Shown of={tools} lines={8} isEmpty={(t) => t.length === 0} empty={<Empty title="No tool calls in this range">They are kept for 90 days.</Empty>}>
        {(rows) => {
          const shown = sortTools(kind ? rows.filter((t) => aboutTool(t.name).kind === kind) : rows, by, dir);
          if (shown.length === 0) return <Empty title="No tool of this kind was called" />;
          return <Table label="Tools" columns={columns} rows={shown} rowKey={(t) => t.name} isSelected={(t) => t.name === chosen} sorting={{ by, dir, onSort: (sort, d) => set({ sort: sort === 'calls' ? '' : sort, dir: d === 'asc' ? 'asc' : '' }) }} />;
        }}
      </Shown>
    </Panel>
  );
}
