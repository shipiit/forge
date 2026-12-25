import type { ButtonHTMLAttributes } from 'react';

const LOOK = {
  primary: 'bg-accent text-[rgb(var(--on-accent))] hover:brightness-110',
  quiet: 'border border-line/[0.12] bg-panel text-text hover:border-line/25 hover:bg-panelStrong',
  bare: 'text-muted hover:bg-line/[0.06] hover:text-text',
  danger: 'border border-bad/40 text-bad hover:bg-bad/10',
};

export function Button({ look = 'quiet', icon = false, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: keyof typeof LOOK; icon?: boolean }) {
  return (
    <button
      type="button"
      className={`inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg text-[13px] font-medium transition-colors active:brightness-90 disabled:pointer-events-none disabled:opacity-45 ${icon ? 'w-8' : 'px-3'} ${LOOK[look]} ${className}`}
      {...rest}
    />
  );
}
