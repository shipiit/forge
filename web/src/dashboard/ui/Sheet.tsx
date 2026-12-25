import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useDialog } from '../hooks/useDialog';
import { Button } from './Button';

/**
 * Details beside the list they came from. The browser's own dialog, so the
 * keyboard stays inside it, Escape closes it, and focus goes back afterwards.
 */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useDialog();
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="fd-slide m-0 ml-auto h-dvh max-h-none w-full max-w-[560px] border-l border-line/[0.1] bg-panel p-0"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-center gap-3 border-b border-line/[0.08] px-5 py-3">
          <h2 className="flex-1 text-[14px] font-semibold">{title}</h2>
          <Button icon look="bare" aria-label="Close" onClick={onClose}>
            <X aria-hidden className="h-4 w-4" />
          </Button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
      </div>
    </dialog>
  );
}
