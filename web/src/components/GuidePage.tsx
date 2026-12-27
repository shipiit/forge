import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { Header, Footer } from './Layout';
import { ScrollProgress } from './ScrollProgress';
import { TocNav } from './TocNav';
import { useActiveSection } from './useActiveSection';
import { rise } from './GuideBits';

export type Toc = [id: string, label: string][];

export interface TocGroup {
  heading?: string;
  items: Toc;
}

/**
 * The shell every long-form page shares: sticky scrollspy sidebar, wide content
 * column, header and footer. Kept in one place so the three guide pages cannot
 * drift apart visually.
 */
export function GuidePage({
  toc,
  eyebrow,
  title,
  subtitle,
  lead,
  intro,
  children,
}: {
  toc: TocGroup[];
  eyebrow: string;
  /** First line of the display headline. */
  title: string;
  /** Second, dimmed line. */
  subtitle: string;
  lead: string;
  /** Optional content directly under the lead (a code block, usually). */
  intro?: ReactNode;
  children: ReactNode;
}) {
  const active = useActiveSection(toc.flatMap((group) => group.items.map(([id]) => id)));

  return (
    <>
      <ScrollProgress />
      <Header />

      <div className="mx-auto grid max-w-[1500px] grid-cols-1 gap-14 px-7 pt-14 lg:grid-cols-[200px_minmax(0,1fr)]">
        <aside className="sticky top-24 hidden max-h-[calc(100vh-7rem)] self-start overflow-y-auto pb-6 lg:block">
          <TocNav groups={toc} active={active} />
        </aside>

        <main className="min-w-0 space-y-16 pb-20">
          <motion.div {...rise}>
            <span className="eyebrow">{eyebrow}</span>
            <h1 className="display mt-6 text-[clamp(40px,6vw,68px)]">
              {title}
              <br />
              <span className="dim">{subtitle}</span>
            </h1>
            <p className="mt-6 max-w-3xl text-[15px] leading-relaxed text-muted">{lead}</p>
            {intro}
          </motion.div>

          <details className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-5 py-4 lg:hidden">
            <summary className="cursor-pointer text-sm font-medium">On this page</summary>
            <div className="mt-5">
              <TocNav groups={toc} active={active} />
            </div>
          </details>

          {children}
        </main>
      </div>

      <Footer />
    </>
  );
}
