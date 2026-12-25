import { useState } from 'react';
import { fmtMs, fmtNum } from '../../../lib/format';
import { Stacked } from '../../charts/Stacked';
import type { Loaded } from '../../hooks/useApi';
import { draw } from '../../lib/draw';
import type { Series } from '../../lib/series';
import { aboutTool } from '../../lib/tools';
import type { ToolBucket } from '../../types';
import { Empty, Panel, Shown } from '../../ui/Panel';
import { Segmented } from '../../ui/Segmented';

const MEASURES = [
  { value: 'calls', label: 'Calls' },
  { value: 'errors', label: 'Failures' },
  { value: 'ms', label: 'Time' },
] as const;
type Of = (typeof MEASURES)[number]['value'];

const byTool = (s: readonly Series[]) => draw('tool', s, (key) => aboutTool(key).name);

export function ToolsChart({ series }: { series: Loaded<ToolBucket[]> }) {
  const [of, setOf] = useState<Of>('calls');
  return (
    <Panel title="Over time" action={<Segmented label="Show" options={MEASURES} value={of} onChange={setOf} />}>
      <Shown of={series} lines={8} isEmpty={(r) => !r.some((b) => b[of] > 0)} empty={<Empty title={of === 'errors' ? 'No call failed in this range' : 'No tool calls in this range'} />}>
        {(rows) => <Stacked label={`Tools, ${of === 'ms' ? 'time' : of === 'errors' ? 'failures' : 'calls'} over time`} rows={rows} measure={of} draw={byTool} format={of === 'ms' ? (n) => (n ? fmtMs(n) : '0') : fmtNum} counted={of !== 'ms'} height={318} />}
      </Shown>
    </Panel>
  );
}
