import { AlertOctagon, CheckCircle2, Hourglass, Wrench, XCircle, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fmtAgo, fmtNum } from '../../lib/format';
import { useApi } from '../hooks/useApi';
import { useLinks } from '../hooks/useLinks';
import { useView } from '../hooks/useView';
import { flowName } from '../lib/names';
import type { Attention } from '../types';
import { Panel, Shown } from '../ui/Panel';

interface Item {
  key: string;
  icon: LucideIcon;
  tone: string;
  title: string;
  detail: string;
  to: string;
}

const times = (n: number, one: string, many = `${one}s`): string => `${fmtNum(n)} ${n === 1 ? one : many}`;

/** What somebody running this should look at now, worst first. */
export function AttentionPanel() {
  const { query } = useView();
  const link = useLinks();
  const attention = useApi<Attention>('attention', query);
  const items = (a: Attention): Item[] => [
    ...a.critical.slice(0, 3).map((f) => ({ key: f.id, icon: AlertOctagon, tone: 'text-bad', title: f.title, detail: `Critical finding in ${f.owner}/${f.repo}${f.pr_number ? ` #${f.pr_number}` : ''}, ${fmtAgo(f.started_at)}`, to: link('/findings', { finding: f.id, severity: 'critical' }) })),
    ...a.failures.slice(0, 3).map((f) => ({ key: `f${f.run_id}`, icon: XCircle, tone: 'text-bad', title: f.error ?? 'Failed without saying why', detail: `${times(f.n, 'failed run')}, last ${fmtAgo(f.at)}`, to: f.n === 1 ? link(`/runs/${f.run_id}`) : link('/runs', { status: 'failed', q: (f.error ?? '').slice(0, 80) }) })),
    ...a.stuck.slice(0, 2).map((r) => ({ key: r.id, icon: Hourglass, tone: 'text-warn', title: `${flowName(r.flow)} never finished`, detail: `${r.owner}/${r.repo}, started ${fmtAgo(r.started_at)}. The process probably stopped.`, to: link(`/runs/${r.id}`) })),
    ...a.tools.slice(0, 2).map((t) => ({ key: `t${t.name}`, icon: Wrench, tone: 'text-warn', title: `${t.name} fails ${Math.round((t.errors / t.calls) * 100)}% of the time`, detail: `${times(t.errors, 'failure')} in ${times(t.calls, 'call')}. Every one costs a turn.`, to: link('/tools', { tool: t.name }) })),
  ];
  return (
    <Panel
      title="Needs attention"
      action={(attention.data?.criticalTotal ?? 0) > 3 && <Link to={link('/findings', { severity: 'critical', fresh: '1' })} className="rounded text-[13px] text-muted hover:text-text hover:underline">All {fmtNum(attention.data?.criticalTotal)} new critical findings</Link>}
      flush
    >
      <Shown
        of={attention}
        lines={3}
        isEmpty={(a) => items(a).length === 0}
        empty={
          <p className="flex items-center gap-2 px-4 pb-4 text-[13px] text-muted">
            <CheckCircle2 aria-hidden className="h-4 w-4 text-ok" /> Nothing. No failures, stuck runs or new critical findings.
          </p>
        }
      >
        {(a) => (
          <ul className="grid grid-cols-1 border-t border-line/[0.08] lg:grid-cols-2">
            {items(a).map((i) => {
              const Icon = i.icon;
              return (
                <li key={i.key} className="relative flex items-start gap-3 border-b border-line/[0.06] px-4 py-2.5 transition-colors hover:bg-line/[0.035] lg:odd:border-r">
                  <Icon aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${i.tone}`} />
                  <div className="min-w-0">
                    <Link to={i.to} className="row-link block truncate text-[13.5px] font-medium">{i.title}</Link>
                    <p className="mt-0.5 truncate text-[12.5px] text-muted">{i.detail}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Shown>
    </Panel>
  );
}
