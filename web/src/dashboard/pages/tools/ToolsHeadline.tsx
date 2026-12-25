import type { ReactNode } from 'react';
import { fmtMs, fmtNum, fmtPct } from '../../../lib/format';
import type { Loaded } from '../../hooks/useApi';
import { useApi } from '../../hooks/useApi';
import { useBefore } from '../../hooks/useBefore';
import { useView } from '../../hooks/useView';
import { change } from '../../lib/measure';
import { aboutTool, failShare, failsMost, takesLongest } from '../../lib/tools';
import type { Summary, Tool } from '../../types';
import { Kpi, KpiRow } from '../../ui/Kpi';
import { Shown } from '../../ui/Panel';

const share = (s: Summary | undefined) => (s?.toolCalls ? s.toolErrors / s.toolCalls : undefined);
const each = (s: Summary | undefined) => (s?.runs ? s.toolCalls / s.runs : undefined);
const spent = (tools: readonly Tool[] | undefined) => tools?.reduce((n, t) => n + (t.total_ms ?? 0), 0);

const Named = ({ children }: { children: ReactNode }) => <span className="block truncate font-mono text-[17px] leading-[30px]">{children}</span>;

export function ToolsHeadline({ tools }: { tools: Loaded<Tool[]> }) {
  const { query } = useView();
  const totals = useApi<Summary>('summary', query);
  const { before, against } = useBefore<Summary>('summary', query);
  const toolsBefore = useBefore<Tool[]>('tools', query).before;
  const worst = failsMost(tools.data ?? []);
  const slowest = takesLongest(tools.data ?? []);
  return (
    <Shown of={totals} lines={2}>
      {(s) => (
        <KpiRow>
          <Kpi label="Calls" value={fmtNum(s.toolCalls)} change={change(s.toolCalls, before?.toolCalls)} against={against} note={`in ${fmtNum(s.runs)} runs`} />
          <Kpi label="Failed" value={s.toolCalls ? fmtPct((share(s) ?? 0) * 100) : '–'} change={change(share(s), share(before))} good="down" against={against} note={`${fmtNum(s.toolErrors)} calls`} />
          <Kpi label="Calls per run" value={each(s)?.toFixed(1) ?? '–'} change={change(each(s), each(before))} against={against} note="on average" />
          <Kpi label="Time in tools" value={fmtMs(spent(tools.data))} change={change(spent(tools.data), spent(toolsBefore))} against={against} note="added up" />
          <Kpi label="Fails most" value={<Named>{worst ? aboutTool(worst.name).name : '–'}</Named>} note={worst ? `${fmtPct(failShare(worst) * 100)} of ${fmtNum(worst.calls)} calls` : 'nothing stands out'} />
          <Kpi label="Takes longest" value={<Named>{slowest ? aboutTool(slowest.name).name : '–'}</Named>} note={slowest ? `typically ${fmtMs(slowest.p50_ms)}` : ''} />
        </KpiRow>
      )}
    </Shown>
  );
}
