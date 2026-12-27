import type { ReactNode } from 'react';
import { fmtMs, fmtNum, fmtTime, shortModel } from '../../lib/format';
import { fileUrl, targetUrl } from '../lib/links';
import { flowName, outputName, triggerName } from '../lib/names';
import { tokensOf } from '../lib/run';
import { workOf, type Deed } from '../lib/work';
import type { RunDetail } from '../types';
import { Button } from '../ui/Button';
import { Outside } from '../ui/Outside';

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="relative grid grid-cols-[24px_minmax(0,1fr)] gap-3 pb-6 last:pb-0 [&:last-child>span]:before:hidden">
      <span aria-hidden className="tnum grid h-6 w-6 place-items-center rounded-full border border-line/[0.14] bg-panel text-[12px] font-medium text-muted before:absolute before:bottom-0 before:left-3 before:top-6 before:w-px before:bg-line/[0.1]">
        {n}
      </span>
      <div className="min-w-0 pt-0.5">
        <h3 className="text-[13.5px] font-medium">{title}</h3>
        <div className="mt-1 grid gap-2 text-[13px] leading-relaxed text-muted">{children}</div>
      </div>
    </li>
  );
}

function Deeds({ of, href }: { of: readonly Deed[]; href?: (text: string) => string | undefined }) {
  return (
    <ul className="grid gap-1">
      {of.map((d) => (
        <li key={d.text} className="flex min-w-0 items-baseline gap-2">
          <code className="min-w-0 truncate font-mono text-[12.5px] text-text" title={d.text}>
            <Outside url={href?.(d.text)}>{d.text}</Outside>
          </code>
          {d.times > 1 && <span className="tnum shrink-0 text-[12px]">{d.times} times</span>}
          {d.failed > 0 && <span className="tnum shrink-0 text-[12px] text-bad">{d.failed} failed</span>}
        </li>
      ))}
    </ul>
  );
}

const count = (n: number, one: string, many = `${one}s`): string => `${fmtNum(n)} ${n === 1 ? one : many}`;

/** The run told in order: what was asked, what the model was given, what it did with it, what came out. */
export function HowItWorked({ detail, onShow }: { detail: RunDetail; onShow: (tab: string) => void }) {
  const { run, turns, tools, findings, outputs, artifacts } = detail;
  const work = workOf(tools);
  const tokens = tokensOf(run);
  const kept = (kind: string) => artifacts.find((a) => a.kind === kind);
  const [conversation, diff] = [kept('transcript'), kept('diff')];
  const target = targetUrl(run);
  // Only a file on a host has an address; a run on somebody's own machine does not.
  const file = (path: string) => (target ? fileUrl({ ...run, file: path, line: null, start_line: null, result_url: target }) : undefined);
  const review = run.flow === 'review';

  const steps: Array<{ title: string; body: ReactNode }> = [
    {
      title: `Asked to: ${flowName(run.flow)}`,
      body: (
        <p>
          {run.actor ? `${run.actor} set it off ${triggerName(run.trigger)}` : `Set off ${triggerName(run.trigger)}`} at {fmtTime(run.started_at)}.
        </p>
      ),
    },
    {
      title: 'What it was given',
      body: (
        <>
          <p>{review ? 'The change, the files it touches, the description and the discussion, all before its first turn.' : 'Its instructions and what was asked, before its first turn.'}</p>
          <div className="flex flex-wrap gap-2">
            {conversation && <Button onClick={() => onShow(conversation.id)}>Read every word</Button>}
            {diff && <Button onClick={() => onShow(diff.id)}>See the change</Button>}
          </div>
        </>
      ),
    },
  ];
  if (work.files.length) steps.push({ title: `Opened ${count(work.files.length, 'file')}`, body: <Deeds of={work.files} href={file} /> });
  if (work.looked.length) steps.push({ title: 'Searched and looked around', body: <Deeds of={work.looked} /> });
  if (work.ran.length) steps.push({ title: `Ran ${count(work.ran.length, 'command')}`, body: <Deeds of={work.ran} /> });
  if (work.changed.length) steps.push({ title: `Changed ${count(work.changed.length, 'file')}`, body: <Deeds of={work.changed} href={file} /> });
  if (work.other.length) steps.push({ title: 'Used other tools', body: <Deeds of={work.other} /> });
  if (tools.length === 0 && turns.length > 0) steps.push({ title: 'Opened nothing else', body: <p>It answered from what it was given and used no tools.</p> });
  steps.push({
    title: run.status === 'running' ? 'Still working' : run.status === 'ok' ? 'Finished' : run.status === 'skipped' ? 'Did not go ahead' : 'Failed',
    body: (
      <>
        {run.error && <p>{run.error}</p>}
        {turns.length > 0 && (
          <p>
            {shortModel(run.model)} read {fmtNum(tokens.read)} tokens and wrote {fmtNum(tokens.written)}, in {count(run.iterations || turns.length, 'turn')}
            {run.ended_at ? ` and ${fmtMs(run.ended_at - run.started_at)}` : ''}.
          </p>
        )}
        {findings.length > 0 ? (
          <div><Button onClick={() => onShow('findings')}>See {count(findings.length, 'finding')}</Button></div>
        ) : (
          review && run.status === 'ok' && <p>{run.stopped_by === 'end' ? 'It found nothing to report.' : 'It stopped before it was done, so finding nothing says little.'}</p>
        )}
        {outputs.length > 0 && (
          <ul className="grid gap-1 text-text">
            {outputs.map((o, i) => (
              <li key={i} className="min-w-0"><Outside url={o.url}>{o.title ?? o.ref ?? outputName(o.kind)}</Outside></li>
            ))}
          </ul>
        )}
      </>
    ),
  });

  return (
    <ol className="border-t border-line/[0.08] px-4 py-5">
      {steps.map((s, i) => (
        <Step key={s.title} n={i + 1} title={s.title}>{s.body}</Step>
      ))}
    </ol>
  );
}
