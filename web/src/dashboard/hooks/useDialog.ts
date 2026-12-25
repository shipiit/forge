import { useLayoutEffect, useRef, type RefObject } from 'react';

/** The browser's own modal, open for as long as the component is there. */
export function useDialog(): RefObject<HTMLDialogElement> {
  const ref = useRef<HTMLDialogElement>(null);
  // A layout effect: it is undone while the dialog is still in the page, and
  // the browser only gives focus back for a dialog it can still find.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return ref;
}
