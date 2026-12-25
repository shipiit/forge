import { CircleDot, FileText, GitBranch, GitCommitHorizontal, GitPullRequest, MessageSquare, Package, Tag, type LucideIcon } from 'lucide-react';
import type { DrawnSeries } from '../charts/BarChart';
import { outputName } from './names';
import { OTHER, type Series } from './series';

/** How each kind of delivery looks, the same in the chart and in the list. */
const LOOK = new Map<string, { icon: LucideIcon; color: string }>([
  ['commit', { icon: GitCommitHorizontal, color: 'rgb(var(--s0))' }],
  ['pull_request', { icon: GitPullRequest, color: 'rgb(var(--s1))' }],
  ['issue', { icon: CircleDot, color: 'rgb(var(--s2))' }],
  ['comment', { icon: MessageSquare, color: 'rgb(var(--s3))' }],
  ['branch', { icon: GitBranch, color: 'rgb(var(--s4))' }],
  ['release', { icon: Tag, color: 'rgb(var(--s5))' }],
  ['file', { icon: FileText, color: 'rgb(var(--s-other))' }],
]);

export const kindLook = (kind: string): { icon: LucideIcon; color: string } => LOOK.get(kind) ?? { icon: Package, color: 'rgb(var(--s-other))' };

export const drawKinds = (series: readonly Series[]): DrawnSeries[] => series.map((s) => ({ ...s, name: s.key === OTHER ? OTHER : outputName(s.key), color: kindLook(s.key).color }));
