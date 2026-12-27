import type { TocGroup } from './GuidePage';

/** The contents of a guide page: a sidebar on wide screens, folded away above the text on narrow ones. */
export function TocNav({ groups, active }: { groups: TocGroup[]; active: string }) {
  return (
    <nav aria-label="On this page" className="space-y-6">
      {groups.map((group, i) => (
        <div key={group.heading ?? i}>
          {group.heading && <p className="mb-2 pl-4 text-[11px] font-semibold uppercase tracking-[0.16em] text-white/55">{group.heading}</p>}
          <ul className="border-l border-white/[0.08]">
            {group.items.map(([id, label]) => {
              const isActive = id === active;
              return (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    aria-current={isActive ? 'true' : undefined}
                    className={`relative block py-1.5 pl-4 text-sm transition-colors duration-200 motion-reduce:transition-none ${
                      isActive ? 'font-medium text-text' : 'text-muted hover:text-text'
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`absolute -left-px top-0 h-full w-px transition-colors duration-200 ${
                        isActive ? 'bg-[rgb(var(--syn-keyword))]' : 'bg-transparent'
                      }`}
                    />
                    {label}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
