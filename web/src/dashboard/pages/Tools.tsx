import { useState } from 'react';
import { useApi } from '../hooks/useApi';
import { useView } from '../hooks/useView';
import { FilterBar } from '../shell/FilterBar';
import { Page } from '../shell/Page';
import type { Tool, ToolBucket, ToolFailure, ToolProblem } from '../types';
import { Button } from '../ui/Button';
import { Empty, Panel, Shown } from '../ui/Panel';
import { Failures } from './tools/Failures';
import { Problems } from './tools/Problems';
import { ToolsChart } from './tools/ToolsChart';
import { ToolSheet } from './tools/ToolSheet';
import { ToolsHeadline } from './tools/ToolsHeadline';
import { ToolsTable } from './tools/ToolsTable';

const FEW = 6;
const MANY = 60;
const NONE: readonly ToolBucket[] = [];

/** What the agent does with its hands: how often, how fast, and what goes wrong. */
export function Tools() {
  const { query, get, set } = useView();
  const chosen = get('tool');
  const [more, setMore] = useState(false);
  const tools = useApi<Tool[]>('tools', query);
  const series = useApi<ToolBucket[]>('tools/series', query);
  const problems = useApi<ToolProblem[]>('tools/problems', { ...query, limit: 5 });
  const failures = useApi<ToolFailure[]>('tools/errors', { ...query, limit: MANY });
  const open = (tool: string) => set({ tool });
  return (
    <Page title="Tools" filters={<FilterBar />}>
      <ToolsHeadline tools={tools} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <ToolsChart series={series} />
        <Panel title="What goes wrong" note="A failed call costs a turn." flush>
          <Shown of={problems} lines={6} isEmpty={(p) => p.length === 0} empty={<Empty title="No call failed in this range" />}>
            {(p) => <Problems rows={p} onOpen={open} />}
          </Shown>
        </Panel>
      </div>
      <ToolsTable tools={tools} series={series.data ?? NONE} chosen={chosen} onOpen={open} />
      <Panel title="Latest failures" flush>
        <Shown of={failures} lines={6} isEmpty={(f) => f.length === 0} empty={<Empty title="No failures" />}>
          {(all) => (
            <>
              <Failures rows={more ? all : all.slice(0, FEW)} />
              {all.length > FEW && (
                <div className="border-t border-line/[0.08] p-2 text-center">
                  <Button look="bare" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Show fewer' : `Show ${all.length - FEW} more`}</Button>
                </div>
              )}
            </>
          )}
        </Shown>
      </Panel>
      {chosen && <ToolSheet key={chosen} name={chosen} tools={tools} series={series.data ?? NONE} onClose={() => set({ tool: '' })} />}
    </Page>
  );
}
