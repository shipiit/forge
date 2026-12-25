import { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { whereToOpen } from '../lib/openAt';

/**
 * Opens a page where its address points. The browser looks for the section
 * before React has drawn it, and the router keeps the scroll position of the
 * page before.
 */
export function OpenAtSection() {
  const { pathname, hash, key } = useLocation();
  const how = useNavigationType();
  const last = useRef<string | null>(null);

  useEffect(() => {
    const place = whereToOpen({ from: last.current, to: pathname, hash, isBackOrForward: how === 'POP' });
    last.current = pathname;
    if (place === 'stay') return;
    if (place === 'top') window.scrollTo({ top: 0, behavior: 'instant' });
    else document.getElementById(place.section)?.scrollIntoView({ behavior: place.isSmooth ? 'auto' : 'instant' });
    // `key` changes when the same link is followed again.
  }, [pathname, hash, how, key]);

  return null;
}
