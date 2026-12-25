import { fmtNum } from '../../lib/format';
import { Stacked } from '../charts/Stacked';
import { useApi } from '../hooks/useApi';
import { useView } from '../hooks/useView';
import { drawKinds } from '../lib/kinds';
import { outputName } from '../lib/names';
import type { Counted } from '../lib/series';
import { FilterBar } from '../shell/FilterBar';
import { Page } from '../shell/Page';
import type { Output, Page as PageOf } from '../types';
import { Pager } from '../ui/Pager';
import { Empty, Panel, Shown } from '../ui/Panel';
import { Segmented } from '../ui/Segmented';
import { DeliveredHeadline } from './delivered/DeliveredHeadline';
import { Feed } from './delivered/Feed';
import { WhereItWent } from './delivered/WhereItWent';

const SIZE = 30;

/** What there is to show for the money: commits, pull requests, issues. */
export function Delivered() {
  const { query, get, set, page } = useView();
  const kind = get('kind');
  const kinds = useApi<Array<{ kind: string; n: number }>>('outputs/kinds', query);
  const series = useApi<Array<Counted & { n: number }>>('outputs/series', query);
  const outputs = useApi<PageOf<Output>>('outputs/search', { ...query, ...(kind ? { kind } : {}), limit: SIZE, offset: (page - 1) * SIZE });
  const all = kinds.data?.reduce((n, k) => n + k.n, 0) ?? 0;
  return (
    <Page title="Delivered" filters={<FilterBar />}>
      <DeliveredHeadline />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Panel title="Over time">
          <Shown of={series} lines={6} isEmpty={(r) => r.length === 0} empty={<Empty title="Nothing in this range" />}>
            {(rows) => <Stacked label="Delivered over time" rows={rows} measure="n" draw={drawKinds} format={fmtNum} counted height={210} />}
          </Shown>
        </Panel>
        <WhereItWent />
      </div>
      <Panel
        title="Everything delivered"
        action={
          (kinds.data?.length ?? 0) > 1 ? (
            <Segmented label="Kind" options={[{ value: '', label: `All ${fmtNum(all)}` }, ...(kinds.data ?? []).map((k) => ({ value: k.kind, label: `${outputName(k.kind)} ${fmtNum(k.n)}` }))]} value={kind} onChange={(v) => set({ kind: v })} />
          ) : undefined
        }
        flush
      >
        <Shown of={outputs} lines={10} isEmpty={(o) => o.total === 0} empty={<Empty title="Nothing delivered in this range">Commits, pull requests and issues made by the agent appear here.</Empty>}>
          {(o) => (
            <>
              <Feed rows={o.rows} />
              <Pager page={page} size={SIZE} total={o.total} onPage={(p) => set({ page: p > 1 ? String(p) : '' })} />
            </>
          )}
        </Shown>
      </Panel>
    </Page>
  );
}
