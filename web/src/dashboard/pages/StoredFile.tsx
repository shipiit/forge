import { Download } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { fmtNum } from '../../lib/format';
import { callText, download, messageOf } from '../lib/api';
import { readTranscript, type TranscriptMessage, type TranscriptPart } from '../lib/run';
import type { Artifact } from '../types';
import { Button } from '../ui/Button';
import { Problem, Skeleton } from '../ui/Panel';

const FOLD_LINES = 16;
const FOLD_CHARS = 1600;

/** Most of a transcript is file contents. Long parts start folded. */
export function Folded({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const lines = text.split('\n');
  const long = lines.length > FOLD_LINES || text.length > FOLD_CHARS;
  return (
    <>
      <pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-[12.5px] leading-relaxed">{open || !long ? text : lines.slice(0, FOLD_LINES).join('\n').slice(0, FOLD_CHARS)}</pre>
      {long && (
        <Button look="bare" className="-ml-3 mt-1 h-7" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : `Show all ${fmtNum(lines.length)} lines`}
        </Button>
      )}
    </>
  );
}

function Part({ part }: { part: TranscriptPart }) {
  if (part.type === 'image') return <p className="text-[13px] text-muted">(an image)</p>;
  const tool = part.type === 'tool_use' ? `Called ${part.name ?? 'a tool'}` : part.type === 'tool_result' ? (part.isError ? 'Answered with an error' : 'Answered') : '';
  if (!tool) return <Folded text={part.text} />;
  return (
    <div className="rounded-lg bg-line/[0.05] px-3 py-2">
      <p className={`mb-1 text-[12px] font-medium ${part.isError ? 'text-bad' : 'text-muted'}`}>{tool}</p>
      <Folded text={part.text} />
    </div>
  );
}

const ROLES: Record<string, string> = { user: 'Given', assistant: 'Agent', system: 'System' };

function Conversation({ segments }: { segments: TranscriptMessage[][] }) {
  return (
    <div className="grid gap-6">
      {segments.map((messages, s) => (
        <section key={s}>
          {segments.length > 1 && <h3 className="mb-2 text-[13px] font-semibold">Part {s + 1}</h3>}
          <ol className="grid gap-4">
            {messages.map((m, i) => (
              <li key={i} className="grid gap-2 md:grid-cols-[72px_minmax(0,1fr)]">
                <span className={`text-[12.5px] font-medium ${m.role === 'assistant' ? 'text-accent' : 'text-muted'}`}>{ROLES[m.role] ?? m.role}</span>
                <div className="grid min-w-0 gap-2">
                  {m.parts.map((p, j) => (
                    <Part key={j} part={p} />
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** A file kept from a run. Asked for only when somebody opens it, which the server writes down. */
export function StoredFile({ artifact, name }: { artifact: Artifact; name: string }) {
  const [text, setText] = useState<string>();
  const [error, setError] = useState<string>();
  const [again, setAgain] = useState(0);
  const path = `artifacts/${artifact.id}`;
  useEffect(() => {
    const stop = new AbortController();
    setText(undefined);
    setError(undefined);
    callText(path, { signal: stop.signal }).then(setText, (err: unknown) => {
      if (!stop.signal.aborted) setError(messageOf(err));
    });
    return () => stop.abort();
  }, [path, again]);
  const segments = useMemo(() => (artifact.kind === 'transcript' && text !== undefined ? readTranscript(text) : undefined), [artifact.kind, text]);

  if (error) return <Problem message={error} onRetry={() => setAgain((n) => n + 1)} />;
  if (text === undefined) return <Skeleton lines={8} />;
  return (
    <div className="border-t border-line/[0.08] px-4 py-4">
      <div className="mb-4 flex justify-end">
        <Button onClick={() => void download(path, name).catch((err: unknown) => setError(messageOf(err)))}>
          <Download aria-hidden className="h-3.5 w-3.5" /> Download
        </Button>
      </div>
      {segments ? <Conversation segments={segments} /> : <Folded text={text || '(empty)'} />}
    </div>
  );
}
