import { fmtNum } from '../../lib/format';
import { useApi } from '../hooks/useApi';
import { useView } from '../hooks/useView';
import { DEFAULTS } from '../lib/filters';
import { FilterBar } from '../shell/FilterBar';
import { Page } from '../shell/Page';
import type { Page as PageOf, Run } from '../types';
import { Button } from '../ui/Button';
import { Export } from '../ui/Export';
import { Pager } from '../ui/Pager';
import { Empty, Panel, Shown } from '../ui/Panel';
import { RunsTable } from './RunsTable';

const SIZE = 50;

export function Runs() {
  const { query, get, set, setFilters, filters, page } = useView();
  const sort = get('sort') || 'started';
  const dir = get('dir') === 'asc' ? 'asc' : 'desc';
  const runs = useApi<PageOf<Run>>('runs/search', { ...query, sort, dir, limit: SIZE, offset: (page - 1) * SIZE });
  return (
    <Page title="Runs" action={<Export of="runs" query={query} />} filters={<FilterBar search="Repository, person, error, #123, run_…" />}>
      <Panel title={runs.data ? `${fmtNum(runs.data.total)} ${runs.data.total === 1 ? 'run' : 'runs'}` : 'Runs'} flush>
        <Shown
          of={runs}
          lines={12}
          isEmpty={(r) => r.total === 0}
          empty={
            <Empty title="No runs match">
              <Button className="mt-1" onClick={() => setFilters({ ...DEFAULTS, days: 0 })}>Show every run</Button>
            </Empty>
          }
        >
          {(r) => (
            <>
              <RunsTable rows={r.rows} sorting={{ by: sort, dir, onSort: (by, d) => set({ sort: by === 'started' ? '' : by, dir: d === 'asc' ? 'asc' : '' }) }} />
              <Pager page={page} size={SIZE} total={r.total} onPage={(p) => set({ page: p > 1 ? String(p) : '' })} />
            </>
          )}
        </Shown>
      </Panel>
      {filters.days !== 0 && <p className="text-[12.5px] text-faint">Totals and exports follow the filters above.</p>}
    </Page>
  );
}
