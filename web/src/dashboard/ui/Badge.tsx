import { AlertOctagon, AlertTriangle, CheckCircle2, CircleDashed, Info, Loader2, MinusCircle, XCircle, type LucideIcon } from 'lucide-react';

type Look = { icon: LucideIcon; tone: string; label: string };

const STATUS: Record<string, Look> = {
  ok: { icon: CheckCircle2, tone: 'text-ok', label: 'Succeeded' },
  failed: { icon: XCircle, tone: 'text-bad', label: 'Failed' },
  skipped: { icon: MinusCircle, tone: 'text-faint', label: 'Skipped' },
  running: { icon: Loader2, tone: 'text-info', label: 'Running' },
};

const SEVERITY: Record<string, Look> = {
  critical: { icon: AlertOctagon, tone: 'text-bad', label: 'Critical' },
  high: { icon: AlertTriangle, tone: 'text-[rgb(var(--serious))]', label: 'High' },
  medium: { icon: AlertTriangle, tone: 'text-warn', label: 'Medium' },
  low: { icon: Info, tone: 'text-info', label: 'Low' },
  info: { icon: Info, tone: 'text-faint', label: 'Info' },
};

const LookIcon = ({ look: { icon: Icon, tone } }: { look: Look }) => <Icon aria-hidden className={`h-3.5 w-3.5 shrink-0 ${tone}`} />;

/** A shape and a word as well as a colour, so it can be read without the colour. */
function Badge({ look }: { look: Look }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px]">
      <LookIcon look={look} />
      {look.label}
    </span>
  );
}

const unknown = (label: string): Look => ({ icon: CircleDashed, tone: 'text-faint', label });

export const StatusBadge = ({ status }: { status: string }) => <Badge look={STATUS[status] ?? unknown(status)} />;
export const StatusIcon = ({ status }: { status: string }) => <LookIcon look={STATUS[status] ?? unknown(status)} />;
export const SeverityBadge = ({ severity }: { severity: string }) => <Badge look={SEVERITY[severity] ?? unknown(severity)} />;
export const severityLabel = (s: string): string => SEVERITY[s]?.label ?? s;

export function Tag({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex items-center whitespace-nowrap rounded-md bg-line/[0.07] px-1.5 py-0.5 text-[11.5px] text-muted">{children}</span>;
}
