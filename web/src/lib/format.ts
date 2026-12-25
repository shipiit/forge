/**
 * Formatting for numbers people compare at a glance.
 *
 * Pinned to en-US throughout: a figure read off this dashboard gets pasted into
 * a spreadsheet or a message, and a viewer on an en-IN locale would otherwise
 * see 9,00,000 where a colleague sees 900,000.
 */
const nf = new Intl.NumberFormat('en-US');
const cents = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function fmtNum(n: number | string | null | undefined): string {
  const v = Number(n ?? 0);
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
  return nf.format(Math.round(v));
}

export function fmtUsd(n: number | string | null | undefined, precise = false): string {
  const v = Number(n ?? 0);
  if (v === 0) return '$0.00';
  if (precise || v < 1) return `$${v.toFixed(v < 0.01 ? 4 : 2)}`;
  return `$${cents.format(v)}`;
}

export function fmtMs(ms: number | string | null | undefined): string {
  const v = Number(ms ?? 0);
  if (!v) return '—';
  if (v < 1000) return `${Math.round(v)}ms`;
  if (v < 59_950) return `${(v / 1000).toFixed(1)}s`;
  const s = Math.round(v / 1000);
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function fmtPct(n: number, digits = 1): string {
  return `${n.toFixed(digits)}%`;
}

export function fmtWhen(ts: number | null | undefined): string {
  if (!ts) return '—';
  return new Date(Number(ts)).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function fmtTime(ts: number | null | undefined): string {
  return ts ? new Date(Number(ts)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace('\u202f', ' ') : '—';
}

export function fmtBytes(n: number | null | undefined): string {
  const v = Number(n ?? 0);
  if (v < 1000) return `${v} B`;
  const units = ['kB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log10(v) / 3) - 1);
  return `${(v / 1000 ** (i + 1)).toFixed(1)} ${units[i]}`;
}

export function fmtAgo(ts: number | null | undefined): string {
  if (!ts) return '—';
  const d = Date.now() - Number(ts);
  if (d < 60_000) return 'just now';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}m ago`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)}h ago`;
  return `${Math.floor(d / 86_400_000)}d ago`;
}

/** Vendor prefixes that appear in fully-qualified model ids. */
const VENDORS = /^(anthropic|openai|amazon|meta|mistral|cohere|ai21|google|deepseek|qwen|us|eu|apac)\./;

/**
 * Short model label: the family, not the routing path.
 *
 * Only a known vendor prefix is stripped. Cutting at the last dot would turn
 * `gpt-4.1` into `1`, which is how a legend ends up labelled with a number.
 */
export function shortModel(model: string): string {
  const last = String(model || '').split('/').pop() ?? '';
  return last.replace(VENDORS, '');
}
