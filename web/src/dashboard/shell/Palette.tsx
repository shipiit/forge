import { ArrowRight, FolderGit2, LogOut, Moon, Search, Sun, type LucideIcon } from 'lucide-react';
import { useId, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSession } from '../hooks/session';
import { useApi } from '../hooks/useApi';
import { useDialog } from '../hooks/useDialog';
import { useLinks } from '../hooks/useLinks';
import type { Facets } from '../types';
import { NAV, SETTINGS } from './nav';

interface Choice {
  id: string;
  label: string;
  group: string;
  icon: LucideIcon;
  run: () => void;
}

const MAX_REPOS = 6;

/** Anywhere in the dashboard from the keyboard. */
export function Palette({ onClose }: { onClose: () => void }) {
  const dialog = useDialog();
  const list = useId();
  const go = useNavigate();
  const link = useLinks();
  const { setTheme, signOut } = useSession();
  const facets = useApi<Facets>('facets');
  const [typed, setTyped] = useState('');
  const [at, setAt] = useState(0);

  const q = typed.trim();
  const has = (label: string) => label.toLowerCase().includes(q.toLowerCase());
  const choices: Choice[] = [
    ...(q ? [{ id: 'search', label: `Search runs for “${q}”`, group: 'Search', icon: Search, run: () => go(link('/runs', { q })) }] : []),
    ...(q ? [{ id: 'find', label: `Search findings for “${q}”`, group: 'Search', icon: Search, run: () => go(link('/findings', { q })) }] : []),
    ...[...NAV, SETTINGS].filter((n) => has(n.label)).map((n) => ({ id: n.path, label: n.label, group: 'Go to', icon: n.icon, run: () => go(link(n.path)) })),
    ...(facets.data?.repos ?? []).filter(has).slice(0, MAX_REPOS).map((repo) => ({ id: repo, label: repo, group: 'Repository', icon: FolderGit2, run: () => go(link('/', { repo })) })),
    ...[
      { id: 'dark', label: 'Dark theme', group: 'Do', icon: Moon, run: () => setTheme('dark') },
      { id: 'light', label: 'Light theme', group: 'Do', icon: Sun, run: () => setTheme('light') },
      { id: 'out', label: 'Sign out', group: 'Do', icon: LogOut, run: signOut },
    ].filter((a) => has(a.label)),
  ];
  const selected = Math.min(at, choices.length - 1);
  const pick = (c: Choice | undefined) => {
    onClose();
    c?.run();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (move) {
      e.preventDefault();
      setAt((selected + move + choices.length) % Math.max(1, choices.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(choices[selected]);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-label="Search"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-[560px] rounded-xl border border-line/[0.14] bg-panel p-0"
    >
      <input
        autoFocus
        role="combobox"
        aria-expanded
        aria-controls={list}
        aria-activedescendant={choices[selected] ? `${list}-${selected}` : undefined}
        aria-label="Search pages, repositories and runs"
        placeholder="Page, repository, #pull request, run, person…"
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
          setAt(0);
        }}
        onKeyDown={onKeyDown}
        className="h-12 w-full border-b border-line/[0.1] bg-transparent px-4 text-[14.5px] !outline-none placeholder:text-faint"
      />
      <ul id={list} role="listbox" aria-label="Results" className="max-h-[52vh] overflow-y-auto p-2">
        {choices.map((c, i) => {
          const Icon = c.icon;
          return (
            <li
              key={`${c.group}-${c.id}`}
              id={`${list}-${i}`}
              role="option"
              aria-selected={i === selected}
              onPointerMove={() => setAt(i)}
              onClick={() => pick(c)}
              className={`flex h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] ${i === selected ? 'bg-line/[0.09]' : ''}`}
            >
              <Icon aria-hidden className="h-4 w-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate">{c.label}</span>
              <span className="text-[12px] text-faint">{c.group}</span>
              {i === selected && <ArrowRight aria-hidden className="h-3.5 w-3.5 text-muted" />}
            </li>
          );
        })}
      </ul>
    </dialog>
  );
}
