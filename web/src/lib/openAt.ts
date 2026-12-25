interface Visit {
  /** The page before, or null for the first one. */
  from: string | null;
  to: string;
  hash: string;
  isBackOrForward: boolean;
}

export type Place = 'top' | 'stay' | { section: string; isSmooth: boolean };

/** Where on a page a visit should land. */
export function whereToOpen({ from, to, hash, isBackOrForward }: Visit): Place {
  if (to.startsWith('/dashboard')) return 'stay';
  const isNewPage = from !== to;
  if (hash.length > 1) return { section: hash.slice(1), isSmooth: !isNewPage };
  return isNewPage && !isBackOrForward ? 'top' : 'stay';
}
