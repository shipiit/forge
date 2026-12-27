import { Link } from 'react-router-dom';
import { fmtAgo, fmtMs, fmtNum, fmtUsd, fmtWhen, shortModel } from '../../lib/format';
import { useLinks } from '../hooks/useLinks';
import { targetUrl } from '../lib/links';
import { flowName, runName } from '../lib/names';
import { tokensOf } from '../lib/run';
import type { Run } from '../types';
import { StatusBadge } from '../ui/Badge';
import { Outside } from '../ui/Outside';
import { Table, type Column, type Sorting } from '../ui/Table';

export function RunsTable({ rows, sorting }: { rows: readonly Run[]; sorting?: Sorting }) {
  const link = useLinks();
  const number = (r: Run) => r.pr_number ?? r.issue_number;
  const columns: Array<Column<Run>> = [
    {
      key: 'run',
      head: 'Run',
      cell: (r) => (
        <>
          <Link to={link(`/runs/${r.id}`)} aria-label={`${flowName(r.flow)}, ${runName(r.id)}`} className="row-link font-medium">{flowName(r.flow)}</Link>
          <div className="mt-0.5 truncate text-[12px] text-faint">{r.actor ? `by ${r.actor}` : r.trigger}</div>
        </>
      ),
    },
    {
      key: 'where',
      head: 'Repository',
      cell: (r) => (
        <span className="block max-w-[150px] truncate sm:max-w-[260px]">
          <span className="hidden text-muted sm:inline">{r.owner}/</span>
          {r.repo}
          {number(r) ? <span className="text-muted"> <Outside url={targetUrl(r)}>#{number(r)}</Outside></span> : null}
        </span>
      ),
    },
    { key: 'status', head: 'Result', cell: (r) => <StatusBadge status={r.status} /> },
    { key: 'model', head: 'Model', from: 'xl', cell: (r) => <span className="text-muted">{shortModel(r.model)}</span> },
    { key: 'findings', head: 'Findings', align: 'right', from: 'lg', cell: (r) => (r.findings ? fmtNum(r.findings) : <span className="text-faint">–</span>) },
    { key: 'tokens', head: 'Tokens', align: 'right', sort: 'tokens', from: 'lg', cell: (r) => <span className="text-muted">{fmtNum(tokensOf(r).total)}</span> },
    { key: 'took', head: 'Took', align: 'right', sort: 'took', from: 'md', cell: (r) => <span className="text-muted">{r.ended_at ? fmtMs(r.ended_at - r.started_at) : '–'}</span> },
    { key: 'cost', head: 'Cost', align: 'right', sort: 'cost', from: 'sm', cell: (r) => fmtUsd(r.usd) },
    { key: 'started', head: 'Started', align: 'right', sort: 'started', from: 'sm', cell: (r) => <time dateTime={new Date(r.started_at).toISOString()} title={fmtWhen(r.started_at)} className="text-muted">{fmtAgo(r.started_at)}</time> },
  ];
  return <Table label="Runs" columns={columns} rows={rows} rowKey={(r) => r.id} {...(sorting ? { sorting } : {})} />;
}
