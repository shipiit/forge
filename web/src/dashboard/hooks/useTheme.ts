import { useCallback, useEffect, useState } from 'react';

const KEY = 'forge.theme';
export type Theme = 'system' | 'dark' | 'light';

const saved = (): Theme => {
  const value = localStorage.getItem(KEY);
  return value === 'dark' || value === 'light' ? value : 'system';
};

/** Set on <html>, where the dashboard's colours look for it. The rest of the site is dark only. */
export function useTheme(): { theme: Theme; setTheme: (t: Theme) => void } {
  const [theme, set] = useState<Theme>(saved);

  useEffect(() => {
    const light = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'system' ? (light.matches ? 'light' : 'dark') : theme;
    };
    apply();
    light.addEventListener('change', apply);
    return () => {
      light.removeEventListener('change', apply);
      document.documentElement.dataset.theme = 'dark';
    };
  }, [theme]);

  const setTheme = useCallback((t: Theme) => {
    localStorage.setItem(KEY, t);
    set(t);
  }, []);
  return { theme, setTheme };
}
