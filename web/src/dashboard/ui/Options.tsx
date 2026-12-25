import { Check, Search } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { matching, startingWith, stepTo } from '../lib/options';
import type { SelectOption } from './Select';

/** More than this and typing is quicker than looking. */
const MANY = 8;
const MARGIN = 12;

/** The open list of a `Select`. The keyboard stays on the search box, or on the list when there is none. */
export function Options({ id, label, options, value, onChoose, onClose }: { id: string; label: string; options: readonly SelectOption[]; value: string; onChoose: (value: string) => void; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const shown = matching(options, typed);
  const [at, setAt] = useState(() => Math.max(0, options.findIndex((o) => o.value === value)));
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [left, setLeft] = useState(0);
  const searchable = options.length > MANY;

  useLayoutEffect(() => {
    (search.current ?? list.current)?.focus({ preventScroll: true });
    const over = (box.current?.getBoundingClientRect().right ?? 0) - (document.documentElement.clientWidth - MARGIN);
    if (over > 0) setLeft(-over);
  }, []);
  useEffect(() => {
    const row = list.current?.children[at];
    if (!list.current || !(row instanceof HTMLElement)) return;
    // Not scrollIntoView, which would move the page as well.
    const top = row.offsetTop - list.current.offsetTop;
    if (top < list.current.scrollTop) list.current.scrollTop = top;
    else if (top + row.offsetHeight > list.current.scrollTop + list.current.clientHeight) list.current.scrollTop = top + row.offsetHeight - list.current.clientHeight;
  }, [at, typed]);

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      return onClose();
    }
    if (e.key === 'Enter' || (e.key === ' ' && !searchable)) {
      e.preventDefault();
      const chosen = shown[at];
      return chosen && onChoose(chosen.value);
    }
    // In a search box, Home and End belong to the text.
    const moved = searchable && (e.key === 'Home' || e.key === 'End') ? undefined : stepTo(e.key, at, shown.length);
    const to = moved ?? (!searchable && e.key.length === 1 && !e.metaKey && !e.ctrlKey ? startingWith(shown, e.key, at) : undefined);
    if (to === undefined) return;
    e.preventDefault();
    setAt(to);
  };
  const active = shown[at] ? `${id}-${at}` : undefined;

  return (
    <div ref={box} style={{ left }} className="fd-pop absolute top-full z-30 mt-1.5 w-[260px] max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border border-line/[0.14] bg-panelStrong" onKeyDown={onKeyDown}>
      {searchable && (
        <div className="relative border-b border-line/[0.1]">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-[11px] h-3.5 w-3.5 text-faint" />
          <input
            ref={search}
            role="combobox"
            aria-label={`Search ${label.toLowerCase()}`}
            aria-expanded
            aria-controls={id}
            aria-autocomplete="list"
            aria-activedescendant={active}
            value={typed}
            placeholder="Search"
            onChange={(e) => {
              setTyped(e.target.value);
              setAt(0);
            }}
            className="fd-plain h-9 w-full bg-transparent pl-9 pr-3 text-[13px] placeholder:text-faint"
          />
        </div>
      )}
      <ul ref={list} id={id} role="listbox" aria-label={label} tabIndex={searchable ? -1 : 0} aria-activedescendant={searchable ? undefined : active} className="fd-plain max-h-[280px] overflow-y-auto p-1">
        {shown.map((o, i) => (
          <li
            key={o.value}
            id={`${id}-${i}`}
            role="option"
            aria-selected={o.value === value}
            onPointerMove={() => i !== at && setAt(i)}
            // Keeps the focus where it is until the choice is made.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChoose(o.value)}
            className={`flex min-h-8 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] ${i === at ? 'bg-line/[0.09]' : ''} ${o.value === value ? 'font-medium text-text' : 'text-muted'}`}
          >
            {o.icon}
            <span className="min-w-0 flex-1 break-words">{o.name}</span>
            {o.value === value && <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-accent" />}
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p role="status" className="px-3.5 pb-3.5 pt-1 text-[13px] text-muted">Nothing matches “{typed}”.</p>}
    </div>
  );
}
