import { Check } from 'lucide-react';

const PERMISSIONS: { scope: string; access: string; unlocks: string[] }[] = [
  {
    scope: 'Contents',
    access: 'Read & write',
    unlocks: ['Clone the repository', 'Push fix branches', 'Open the change-history PR'],
  },
  {
    scope: 'Pull requests',
    access: 'Read & write',
    unlocks: ['Read the diff under review', 'Post inline review comments', 'Open pull requests'],
  },
  {
    scope: 'Issues',
    access: 'Read & write',
    unlocks: ['Read issues and threads', 'Post and update its own comments', 'Apply the review-always label'],
  },
  {
    scope: 'Checks',
    access: 'Read & write',
    unlocks: ['Post the review check run', 'Write the severity table and annotations'],
  },
  {
    scope: 'Actions',
    access: 'Read',
    unlocks: ['Read failing CI logs so it can auto-fix a red build'],
  },
  {
    scope: 'Metadata',
    access: 'Read',
    unlocks: ['Mandatory for every GitHub App'],
  },
];

/** Each permission the App asks for, and what granting it turns on. */
export function PermissionTable() {
  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.08]">
      <div className="hidden grid-cols-[160px_130px_1fr] gap-4 border-b border-white/[0.08] bg-white/[0.02] px-5 py-3 text-[11px] uppercase tracking-[0.16em] text-muted sm:grid">
        <span>Permission</span>
        <span>Access</span>
        <span>What it turns on</span>
      </div>
      {PERMISSIONS.map((p, i) => (
        <div
          key={p.scope}
          className={`grid grid-cols-1 gap-2 px-5 py-4 transition-colors hover:bg-white/[0.02] sm:grid-cols-[160px_130px_1fr] sm:gap-4 ${
            i ? 'border-t border-white/[0.08]' : ''
          }`}
        >
          <span className="text-[14px] font-semibold">{p.scope}</span>
          <span className="text-sm text-[rgb(var(--syn-keyword))]">{p.access}</span>
          <ul className="space-y-1">
            {p.unlocks.map((u) => (
              <li key={u} className="flex gap-2 text-sm leading-relaxed text-muted">
                <Check size={13} className="mt-1 shrink-0 text-[rgb(var(--syn-string))]" />
                <span>{u}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
