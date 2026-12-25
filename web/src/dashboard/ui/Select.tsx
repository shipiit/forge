import { ChevronDown } from 'lucide-react';
import { useId, useRef, useState, type ReactNode } from 'react';
import type { Option } from '../lib/options';
import { Options } from './Options';

export interface SelectOption extends Option {
  icon?: ReactNode;
}

/** Choose one, or none: `all` is what none is called. */
export function Select({ label, all, value, options, onChange }: { label: string; all: string; value: string; options: readonly SelectOption[]; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const chosen = options.find((o) => o.value === value && value !== '');

  const close = (): void => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <div ref={root} className="relative" onBlur={(e) => !root.current?.contains(e.relatedTarget) && setOpen(false)}>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`${label}: ${chosen?.name ?? 'all'}`}
        // Otherwise the open list loses focus and closes just before the click opens it again.
        onMouseDown={(e) => open && e.preventDefault()}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={(e) => {
          if (open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
          e.preventDefault();
          setOpen(true);
        }}
        className={`inline-flex h-8 max-w-[220px] items-center gap-2 rounded-lg border px-2.5 text-[13px] transition-colors ${
          chosen ? 'border-accent/50 bg-accent/[0.08] text-text hover:border-accent/80' : 'border-line/[0.12] bg-panel text-muted hover:border-line/25 hover:text-text'
        } ${open && !chosen ? 'border-line/30 text-text' : ''}`}
      >
        {chosen?.icon}
        <span className="truncate">{chosen?.name ?? label}</span>
        <ChevronDown aria-hidden className={`h-3.5 w-3.5 shrink-0 text-faint transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <Options
          id={id}
          label={label}
          options={[{ value: '', name: all }, ...options]}
          value={chosen ? value : ''}
          onClose={close}
          onChoose={(v) => {
            onChange(v);
            close();
          }}
        />
      )}
    </div>
  );
}
