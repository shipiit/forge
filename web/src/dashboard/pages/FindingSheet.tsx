import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ruleLabel } from '../../lib/cwe';
import { fmtWhen, shortModel } from '../../lib/format';
import { useApi } from '../hooks/useApi';
import { useLinks } from '../hooks/useLinks';
import { fileUrl } from '../lib/links';
import { flowName } from '../lib/names';
import type { FindingDetail } from '../types';
import { SeverityBadge, Tag } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Fact } from '../ui/Fact';
import { Outside } from '../ui/Outside';
import { Shown } from '../ui/Panel';
import { Sheet } from '../ui/Sheet';

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState<'copied' | 'refused'>();
  const copy = () => navigator.clipboard.writeText(text).then(() => setDone('copied'), () => setDone('refused'));
  return (
    <Button look="bare" className="h-7" onClick={() => void copy()}>
      {done === 'copied' ? <Check aria-hidden className="h-3.5 w-3.5 text-ok" /> : <Copy aria-hidden className="h-3.5 w-3.5" />}
      <span aria-live="polite">{done === 'copied' ? 'Copied' : done === 'refused' ? 'The browser refused' : 'Copy'}</span>
    </Button>
  );
}

export function FindingSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const link = useLinks();
  const finding = useApi<FindingDetail>('findings/detail', { id });
  return (
    <Sheet title="Finding" onClose={onClose}>
      <Shown of={finding} lines={8}>
        {(f) => (
          <div className="grid gap-5">
            <div>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <SeverityBadge severity={f.severity} />
                <Tag>{f.lens}</Tag>
                {f.pre_existing ? <Tag>was there before</Tag> : null}
              </div>
              <h3 className="text-[17px] font-semibold leading-snug">{f.title}</h3>
              <p className="mt-1.5 font-mono text-[12.5px]">
                <Outside url={fileUrl(f)}>{f.file}{f.line ? `:${f.line}` : ''}</Outside>
              </p>
            </div>
            <p className="whitespace-pre-wrap break-words text-[14px] leading-relaxed">{f.body ?? 'This run was recorded before explanations were kept.'}</p>
            {f.suggestion && (
              <div className="rounded-lg border border-line/[0.1]">
                <div className="flex items-center justify-between border-b border-line/[0.08] py-1 pl-3 pr-1 text-[12.5px] font-medium">
                  Suggested change <CopyButton text={f.suggestion} />
                </div>
                <pre className="overflow-x-auto px-3 py-2.5 font-mono text-[12.5px] leading-relaxed">{f.suggestion}</pre>
              </div>
            )}
            <dl className="grid grid-cols-2 gap-4 border-t border-line/[0.08] pt-5">
              <Fact label="Rule">{ruleLabel(f.category)}</Fact>
              <Fact label="Repository">{f.owner}/{f.repo}</Fact>
              <Fact label="Reported in">
                <Outside url={f.result_url}>{f.pr_number ? `Pull request #${f.pr_number}` : flowName(f.flow)}</Outside>
              </Fact>
              <Fact label="Posted">{f.posted_inline ? 'On the line' : 'In the summary'}</Fact>
              <Fact label="Model">{shortModel(f.model)}</Fact>
              <Fact label="Found">{fmtWhen(f.started_at)}</Fact>
            </dl>
            <Link to={link(`/runs/${f.run_id}`, { finding: '' })} className="justify-self-start rounded text-[13.5px] underline decoration-line/30 underline-offset-2 hover:decoration-current">
              Open the run that found it
            </Link>
          </div>
        )}
      </Shown>
    </Sheet>
  );
}
