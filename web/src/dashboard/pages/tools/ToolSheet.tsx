import type { ReactNode } from 'react';
import { fmtAgo, fmtBytes, fmtMs, fmtNum, fmtPct } from '../../../lib/format';
import { RankBars } from '../../charts/RankBars';
import { Stacked } from '../../charts/Stacked';
import { useApi, type Loaded } from '../../hooks/useApi';
import { useView } from '../../hooks/useView';
import { drawResults } from '../../lib/draw';
import { flowName } from '../../lib/names';
import type { Series } from '../../lib/series';
import { aboutTool, failShare, KINDS } from '../../lib/tools';
import type { Tool, ToolBucket, ToolFailure, ToolProblem, ToolUse } from '../../types';
import { Tag } from '../../ui/Badge';
import { Fact } from '../../ui/Fact';
import { Empty, Shown } from '../../ui/Panel';
import { Sheet } from '../../ui/Sheet';
import { ToolIcon } from '../../ui/ToolIcon';
import { Failures } from './Failures';
import { Problems } from './Problems';

const LATEST = 10;
const results = (s: readonly Series[]) => drawResults(s, (key) => (key === 'ok' ? 'Worked' : 'Failed'));

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h3 className="mb-3 text-[13.5px] font-semibold">{title}</h3>
    {children}
  </section>
);
/** Lists that bring their own spacing, from edge to edge of a frame. */
const Framed = ({ children }: { children: ReactNode }) => <div className="overflow-hidden rounded-lg border border-line/[0.1] [&>ul]:border-t-0">{children}</div>;

export function ToolSheet({ name, tools, series, onClose }: { name: string; tools: Loaded<Tool[]>; series: readonly ToolBucket[]; onClose: () => void }) {
  const { query } = useView();
  const one = { ...query, name };
  const uses = useApi<ToolUse[]>('tools/uses', one);
  const problems = useApi<ToolProblem[]>('tools/problems', { ...one, limit: 5 });
  const failures = useApi<ToolFailure[]>('tools/errors', { ...one, limit: LATEST });
  const about = aboutTool(name);
  const outcomes = series.filter((b) => b.key === name).flatMap((b) => [{ bucket: b.bucket, key: 'ok', n: b.calls - b.errors }, { bucket: b.bucket, key: 'failed', n: b.errors }]);
  return (
    <Sheet title="Tool" onClose={onClose}>
      <div className="grid gap-7">
        <div className="flex items-center gap-3">
          <ToolIcon tool={name} />
          <div className="min-w-0 flex-1">
            <h3 className="break-all font-mono text-[16px] font-semibold">{about.name}</h3>
            {about.about && <p className="text-[13px] text-muted">{about.about}</p>}
          </div>
          {about.kind !== 'other' && <Tag>{KINDS[about.kind]}</Tag>}
        </div>
        <Shown of={tools} lines={3}>
          {(all) => {
            const t = all.find((x) => x.name === name);
            if (!t) return <Empty title="Not called in this range" />;
            return (
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <Fact label="Calls">{fmtNum(t.calls)} in {fmtNum(t.runs)} {t.runs === 1 ? 'run' : 'runs'}</Fact>
                <Fact label="Failed">{fmtNum(t.errors)} ({fmtPct(failShare(t) * 100)})</Fact>
                <Fact label="Time spent">{fmtMs(t.total_ms)}</Fact>
                <Fact label="Last used">{fmtAgo(t.last_at)}</Fact>
                <Fact label="Typical">{fmtMs(t.p50_ms)}</Fact>
                <Fact label="Slowest 5%">over {fmtMs(t.p95_ms)}</Fact>
                <Fact label="Longest">{fmtMs(t.max_ms)}</Fact>
                <Fact label="Answers">{fmtBytes(t.bytes)}</Fact>
              </dl>
            );
          }}
        </Shown>
        {outcomes.length > 0 && (
          <Part title="Calls over time">
            <Stacked label={`Calls of ${about.name} over time`} rows={outcomes} measure="n" draw={results} format={fmtNum} counted height={150} />
          </Part>
        )}
        <Part title="Used for">
          <Shown of={uses} lines={3} isEmpty={(u) => u.length === 0} empty={<p className="text-[13px] text-muted">Nothing in this range.</p>}>
            {(u) => <RankBars rows={u.map((x) => ({ key: x.key, name: flowName(x.key), value: x.calls, shown: `${fmtNum(x.calls)}${x.errors ? `, ${fmtNum(x.errors)} failed` : ''}` }))} />}
          </Shown>
        </Part>
        <Part title="Why it fails">
          <Shown of={problems} lines={3} isEmpty={(p) => p.length === 0} empty={<p className="text-[13px] text-muted">It has not failed in this range.</p>}>
            {(p) => <Framed><Problems rows={p} /></Framed>}
          </Shown>
        </Part>
        {(failures.data?.length ?? 1) > 0 && (
          <Part title="Latest failures">
            <Shown of={failures} lines={4}>{(f) => <Framed><Failures rows={f} named={false} /></Framed>}</Shown>
          </Part>
        )}
      </div>
    </Sheet>
  );
}
