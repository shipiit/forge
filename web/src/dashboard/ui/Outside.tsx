import { ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import { safeUrl } from '../lib/links';

/** A link out of the dashboard, or plain text when the address is not one to follow. */
export function Outside({ url, children }: { url: string | null | undefined; children: ReactNode }) {
  const safe = safeUrl(url);
  if (!safe) return <>{children}</>;
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer" className="relative z-10 inline-flex max-w-full items-center gap-1 rounded underline decoration-line/30 underline-offset-2 hover:decoration-current">
      <span className="truncate">{children}</span>
      <ExternalLink aria-label="(opens GitHub)" className="h-3 w-3 shrink-0" />
    </a>
  );
}
