import { FileSearch, PencilLine, Plug, SquareTerminal, Wrench, type LucideIcon } from 'lucide-react';
import { aboutTool, type ToolKind } from '../lib/tools';

const ICON: Record<ToolKind, LucideIcon> = { read: FileSearch, change: PencilLine, run: SquareTerminal, connected: Plug, other: Wrench };

export function ToolIcon({ tool }: { tool: string }) {
  const Icon = ICON[aboutTool(tool).kind];
  return (
    <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-line/[0.07] text-muted">
      <Icon className="h-4 w-4" />
    </span>
  );
}
