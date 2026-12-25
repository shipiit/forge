import { Menu, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '../ui/Button';
import { Palette } from './Palette';
import { Sidebar } from './Sidebar';

export function Shell({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearching((s) => !s);
      } else if (e.key === 'Escape') setMenu(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const openSearch = () => {
    setMenu(false);
    setSearching(true);
  };
  return (
    <>
      <a href="#main" className="sr-only z-50 rounded-lg bg-accent px-3 py-2 text-[13px] text-[rgb(var(--on-accent))] focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>
      <div className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-line/[0.08] bg-rail px-3 lg:hidden">
        <Button icon look="bare" aria-label={menu ? 'Close menu' : 'Open menu'} aria-expanded={menu} onClick={() => setMenu(!menu)}>
          {menu ? <X aria-hidden className="h-4 w-4" /> : <Menu aria-hidden className="h-4 w-4" />}
        </Button>
        <span className="text-[14px] font-semibold">ShipIT Forge</span>
      </div>
      {menu && <div aria-hidden className="fixed inset-0 z-30 bg-black/50 lg:hidden" onClick={() => setMenu(false)} />}
      <aside className={`fixed inset-y-0 left-0 z-40 w-[224px] border-r border-line/[0.08] ${menu ? '' : 'hidden'} lg:block`}>
        <Sidebar onSearch={openSearch} onGo={() => setMenu(false)} />
      </aside>
      <main id="main" className="min-w-0 lg:pl-[224px]">{children}</main>
      {searching && <Palette onClose={() => setSearching(false)} />}
    </>
  );
}
