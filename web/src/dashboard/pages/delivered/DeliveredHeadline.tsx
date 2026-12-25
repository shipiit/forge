import { fmtNum, fmtPct, fmtUsd } from '../../../lib/format';
import { useApi } from '../../hooks/useApi';
import { useBefore } from '../../hooks/useBefore';
import { useView } from '../../hooks/useView';
import { change } from '../../lib/measure';
import type { OutputSummary, Summary } from '../../types';
import { Kpi, KpiRow } from '../../ui/Kpi';
import { Shown } from '../../ui/Panel';

const each = (s: OutputSummary | undefined) => (s?.total ? s.usd / s.total : undefined);

export function DeliveredHeadline() {
  const { query } = useView();
  const made = useApi<OutputSummary>('outputs/summary', query);
  const { before, against } = useBefore<OutputSummary>('outputs/summary', query);
  const runs = useApi<Summary>('summary', query).data?.runs;
  return (
    <Shown of={made} lines={2}>
      {(s) => (
        <KpiRow>
          <Kpi label="Delivered" value={fmtNum(s.total)} change={change(s.total, before?.total)} good="up" against={against} note="in this range" />
          <Kpi label="Runs that delivered" value={fmtNum(s.runs)} note={runs ? `${fmtPct((s.runs / runs) * 100, 0)} of ${fmtNum(runs)} runs` : ''} />
          <Kpi label="Cost of each" value={s.total ? fmtUsd(each(s)) : '–'} change={change(each(s), each(before))} good="down" against={against} note="on average" />
          <Kpi label="Spent on them" value={fmtUsd(s.usd)} change={change(s.usd, before?.usd)} against={against} note="in this range" />
          <Kpi label="Repositories" value={fmtNum(s.repos)} change={change(s.repos, before?.repos)} against={against} note="received something" />
          <Kpi label="People" value={fmtNum(s.people)} change={change(s.people, before?.people)} against={against} note="set it off" />
        </KpiRow>
      )}
    </Shown>
  );
}
