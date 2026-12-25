import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { call, messageOf } from '../lib/api';
import type { Query } from '../lib/filters';
import { RefreshContext } from './refresh';

export interface Loaded<T> {
  data: T | undefined;
  error: string | undefined;
  loading: boolean;
  /** What is shown is from before the last attempt failed. */
  stale: boolean;
  retry: () => void;
}

/**
 * Something the server knows, kept current.
 *
 * What was there stays on screen while newer data is on its way or did not
 * come, so a panel never goes blank because a refresh failed. A null path asks
 * for nothing.
 */
export function useApi<T>(path: string | null, query?: Query): Loaded<T> {
  const { tick, background } = useContext(RefreshContext);
  const [state, setState] = useState<{ key: string; data?: T; error?: string; loading: boolean }>({ key: '', loading: true });
  const [again, setAgain] = useState(0);
  const key = `${path} ${JSON.stringify(query ?? {})}`;
  const isTimer = useRef(false);
  isTimer.current = background;

  useEffect(() => {
    if (path === null) return;
    const stop = new AbortController();
    setState((s) => ({ ...s, loading: true }));
    call<T>(path, { signal: stop.signal, background: isTimer.current, ...(query ? { query } : {}) }).then(
      (data) => setState({ key, data, loading: false }),
      (err: unknown) => {
        if (!stop.signal.aborted) setState((s) => ({ key, loading: false, error: messageOf(err), ...(s.data !== undefined && s.key === key ? { data: s.data } : {}) }));
      },
    );
    return () => stop.abort();
    // `key` stands for path and query, which are new objects on every render.
  }, [key, tick, again]);

  const retry = useCallback(() => setAgain((n) => n + 1), []);
  return { data: state.data, error: state.error, loading: state.loading, stale: state.error !== undefined && state.data !== undefined, retry };
}
