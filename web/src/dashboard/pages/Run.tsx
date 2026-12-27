import { ChevronLeft, ExternalLink, XCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { fmtMs, fmtNum, fmtPct, fmtUsd, fmtWhen, shortModel } from '../../lib/format';
import { useApi } from '../hooks/useApi';
import { useLinks } from '../hooks/useLinks';
import { targetUrl } from '../lib/links';
import { flowName, outputName, runName } from '../lib/names';
import { costOf, tokensOf } from '../lib/run';
import { Page } from '../shell/Page';
import type { Artifact, Output, Run as RunRow, RunDetail } from '../types';
import { SeverityBadge, StatusBadge, Tag } from '../ui/Badge';
import { Kpi, KpiRow } from '../ui/Kpi';
import { Empty, Panel, Shown } from '../ui/Panel';
import { Outside } from '../ui/Outside';
import { Segmented } from '../ui/Segmented';
import { HowItWorked } from './HowItWorked';
import { StoredFile } from './StoredFile';
import { Timeline } from './Timeline';

const FILES: Record<string, { label: string; ext: string }> = {
  transcript: { label: 'Conversation', ext: 'json' },
  final_text: { label: 'Answer', ext: 'md' },
  diff: { label: 'Changes', ext: 'diff' },
  findings: { label: 'Raw findings', ext: 'json' },
};
const fileLabel = (a: Artifact): string => FILES[a.kind]?.label ?? a.kind;

const targetName = (run: RunRow): string | undefined => (run.pr_number ? `Pull request #${run.pr_number}` : run.issue_number ? `Issue #${run.issue_number}` : undefined);

function OpenOnGitHub({ run }: { run: RunRow }) {
  const url = targetUrl(run);
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line/[0.12] bg-panel px-3 text-[13px] font-medium transition-colors hover:border-line/25 hover:bg-panelStrong">
      Open {targetName(run)?.toLowerCase()} <ExternalLink aria-hidden className="h-3.5 w-3.5" />
    </a>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12.5px] text-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-[13.5px]">{children}</dd>
    </div>
  );
}

function Findings({ detail }: { detail: RunDetail }) {
  const link = useLinks();
  if (detail.findings.length === 0) return <Empty title="Nothing was found" />;
  return (
    <ul className="border-t border-line/[0.08]">
      {detail.findings.map((f) => (
        <li key={f.id} className="relative flex items-center gap-4 border-b border-line/[0.06] px-4 py-2.5 last:border-0 hover:bg-line/[0.035]">
          <span className="w-20 shrink-0"><SeverityBadge severity={f.severity} /></span>
          <span className="min-w-0">
            <Link to={link('/findings', { finding: f.id })} className="row-link block truncate text-[13.5px] font-medium">{f.title}</Link>
            <code className="block truncate font-mono text-[12px] text-muted">{f.file}{f.line ? `:${f.line}` : ''}</code>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Delivered({ outputs }: { outputs: Output[] }) {
  if (outputs.length === 0) return <Empty title="This run left nothing behind">It may have answered in a comment.</Empty>;
  return (
    <ul className="border-t border-line/[0.08]">
      {outputs.map((o, i) => (
        <li key={i} className="flex items-center gap-3 border-b border-line/[0.06] px-4 py-2.5 text-[13.5px] last:border-0">
          <span className="min-w-0 flex-1"><Outside url={o.url}>{o.title ?? o.ref ?? outputName(o.kind)}</Outside></span>
          <Tag>{outputName(o.kind)}</Tag>
        </li>
      ))}
    </ul>
  );
}

function Body({ detail }: { detail: RunDetail }) {
  const { run, turns, tools, findings, outputs, artifacts } = detail;
  const [tab, setTab] = useState('how');
  const tokens = tokensOf(run);
  const file = artifacts.find((a) => a.id === tab);
  const tabs = [
    { value: 'how', label: 'How it worked' },
    { value: 'timeline', label: `Timeline ${turns.length}` },
    { value: 'findings', label: `Findings ${findings.length}` },
    { value: 'delivered', label: `Delivered ${outputs.length}` },
    ...artifacts.map((a) => ({ value: a.id, label: fileLabel(a) })),
  ];
  return (
    <>
      {run.error && (
        <div role="alert" className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-[13.5px] ${run.status === 'failed' ? 'border-bad/35 bg-bad/[0.08]' : 'border-line/[0.12] bg-panel'}`}>
          {run.status === 'failed' && <XCircle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-bad" />}
          <p className="min-w-0 break-words">{run.error}</p>
        </div>
      )}
      <KpiRow>
        <Kpi label="Result" value={<span className="text-[15px] font-medium"><StatusBadge status={run.status} /></span>} note={run.stopped_by && run.stopped_by !== 'end' ? `stopped by ${run.stopped_by}` : undefined} />
        <Kpi label="Cost" value={costOf(run, true)} note={run.status === 'running' ? 'known when it ends' : `${fmtUsd(run.usd_uncached, true)} without caching`} />
        <Kpi label="Took" value={run.ended_at ? fmtMs(run.ended_at - run.started_at) : '–'} note={`${run.iterations} ${run.iterations === 1 ? 'turn' : 'turns'}`} />
        <Kpi label="Tokens" value={fmtNum(tokens.total)} note={`${fmtNum(tokens.written)} written`} />
        <Kpi label="From cache" value={tokens.read ? fmtPct((run.cache_read / tokens.read) * 100) : '–'} note="of what it read" />
        <Kpi label="Tool calls" value={fmtNum(tools.length)} note={`${tools.filter((t) => !t.ok).length} failed`} />
      </KpiRow>
      <Panel>
        <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Fact label="Repository">{run.owner}/{run.repo}</Fact>
          <Fact label="For">
            <Outside url={targetUrl(run) ?? run.result_url}>{targetName(run) ?? (run.result_url ? 'Result' : '–')}</Outside>
          </Fact>
          <Fact label="Started">{fmtWhen(run.started_at)}</Fact>
          <Fact label="Set off by">{[run.actor, run.trigger].filter(Boolean).join(', ')}</Fact>
          <Fact label="Model">{shortModel(run.model)}{run.fell_back_to ? `, then ${shortModel(run.fell_back_to)}` : ''}</Fact>
          <Fact label="Provider">{run.provider}</Fact>
          <Fact label="Ran as">{{ app: 'GitHub App', action: 'GitHub Action', cli: 'Command line' }[run.surface] ?? run.surface}</Fact>
          <Fact label="Routine or skill">{run.routine ?? run.skill ?? '–'}</Fact>
        </dl>
      </Panel>
      <Panel title="What happened" action={<Segmented label="Show" options={tabs} value={tab} onChange={setTab} />} flush>
        {tab === 'how' && <HowItWorked detail={detail} onShow={setTab} />}
        {tab === 'timeline' && <Timeline turns={turns} tools={tools} />}
        {tab === 'findings' && <Findings detail={detail} />}
        {tab === 'delivered' && <Delivered outputs={outputs} />}
        {file && <StoredFile key={file.id} artifact={file} name={`${runName(run.id)}-${file.kind}.${FILES[file.kind]?.ext ?? 'txt'}`} />}
      </Panel>
    </>
  );
}

export function Run() {
  const { id = '' } = useParams();
  const link = useLinks();
  const detail = useApi<RunDetail>(`runs/${encodeURIComponent(id)}`);
  return (
    <Page
      title={detail.data ? `${flowName(detail.data.run.flow)} · ${runName(id)}` : runName(id)}
      action={detail.data && <OpenOnGitHub run={detail.data.run} />}
      before={
        <Link to={link('/runs')} className="mb-1 inline-flex items-center gap-0.5 rounded text-[13px] text-muted hover:text-text">
          <ChevronLeft aria-hidden className="h-3.5 w-3.5" /> Runs
        </Link>
      }
    >
      <Shown of={detail} lines={10}>{(d) => <Body detail={d} />}</Shown>
    </Page>
  );
}
