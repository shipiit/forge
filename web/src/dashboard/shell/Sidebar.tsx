import { LogOut, Search } from 'lucide-react';
import { useContext } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useSession } from '../hooks/session';
import { RootContext, useLinks } from '../hooks/useLinks';
import { assetUrl } from '../lib/api';
import { NAV, SETTINGS, type NavItem } from './nav';

function Item({ item, onGo }: { item: NavItem; onGo: () => void }) {
  const root = useContext(RootContext);
  const { pathname } = useLocation();
  const link = useLinks();
  const here = pathname.replace(/\/$/, '');
  const target = `${root}${item.path}`.replace(/\/$/, '');
  const on = item.path === '/' ? here === target : here === target || here.startsWith(`${target}/`);
  const Icon = item.icon;
  return (
    <Link
      to={link(item.path)}
      onClick={onGo}
      aria-current={on ? 'page' : undefined}
      className={`flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] transition-colors ${on ? 'bg-line/[0.09] font-medium text-text' : 'text-muted hover:bg-line/[0.05] hover:text-text'}`}
    >
      <Icon aria-hidden className={`h-4 w-4 ${on ? 'text-accent' : ''}`} />
      {item.label}
    </Link>
  );
}

export function Sidebar({ onSearch, onGo }: { onSearch: () => void; onGo: () => void }) {
  const { who, signOut } = useSession();
  return (
    <div className="flex h-full flex-col bg-rail px-3 py-3">
      <div className="flex h-10 items-center gap-2.5 px-2 text-[14.5px] font-semibold">
        <img src={assetUrl('logo.png')} alt="" width={22} height={22} className="rounded-md" />
        ShipIT Forge
      </div>
      <button type="button" onClick={onSearch} className="mb-3 mt-2 flex h-9 items-center gap-2 rounded-lg border border-line/[0.1] px-2.5 text-[13px] text-muted transition-colors hover:border-line/20 hover:text-text">
        <Search aria-hidden className="h-3.5 w-3.5" />
        <span className="flex-1 text-left">Search</span>
        <kbd className="rounded bg-line/[0.08] px-1.5 py-0.5 font-sans text-[11px]">⌘K</kbd>
      </button>
      <nav aria-label="Dashboard" className="grid gap-0.5">
        {NAV.map((item) => (
          <Item key={item.path} item={item} onGo={onGo} />
        ))}
      </nav>
      <div className="mt-auto grid gap-0.5 border-t border-line/[0.08] pt-3">
        <Item item={SETTINGS} onGo={onGo} />
        <div className="flex h-9 items-center gap-2 pl-2.5 text-[13px] text-muted">
          <span className="min-w-0 flex-1 truncate" title={who.username}>{who.username ?? 'Shared token'}</span>
          <button type="button" onClick={signOut} aria-label="Sign out" title="Sign out" className="grid h-8 w-8 place-items-center rounded-lg transition-colors hover:bg-line/[0.06] hover:text-text">
            <LogOut aria-hidden className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
