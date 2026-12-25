import { CircleDollarSign, GitPullRequestArrow, LayoutDashboard, ListTree, Settings, ShieldAlert, Wrench, type LucideIcon } from 'lucide-react';

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
}

export const NAV: readonly NavItem[] = [
  { path: '/', label: 'Overview', icon: LayoutDashboard },
  { path: '/runs', label: 'Runs', icon: ListTree },
  { path: '/findings', label: 'Findings', icon: ShieldAlert },
  { path: '/delivered', label: 'Delivered', icon: GitPullRequestArrow },
  { path: '/spend', label: 'Spend', icon: CircleDollarSign },
  { path: '/tools', label: 'Tools', icon: Wrench },
];
export const SETTINGS: NavItem = { path: '/settings', label: 'Settings', icon: Settings };
