import { createContext, useCallback, useEffect, useMemo, useState } from 'react';

const EVERY_MS = 60_000;

export interface Refresh {
  tick: number;
  /** Whether the last tick was the timer's and not a person's. */
  background: boolean;
  at: number;
  refresh: () => void;
}

export const RefreshContext = createContext<Refresh>({ tick: 0, background: false, at: 0, refresh: () => {} });

/** Left open on a second screen, the page keeps itself current, but only while somebody can see it. */
export function useRefresh(): Refresh {
  const [state, setState] = useState({ tick: 0, background: false, at: Date.now() });
  const bump = useCallback((background: boolean) => setState((s) => ({ tick: s.tick + 1, background, at: Date.now() })), []);
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === 'visible' && bump(true), EVERY_MS);
    return () => clearInterval(timer);
  }, [bump]);
  return useMemo(() => ({ ...state, refresh: () => bump(false) }), [state, bump]);
}
