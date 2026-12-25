import { useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import { VIEWS } from './lib/tour';
import { rise } from './motion';

export function DashboardTour() {
  const [at, setAt] = useState(0);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const view = VIEWS[at] ?? VIEWS[0];

  const onKeyDown = (e: KeyboardEvent): void => {
    const last = VIEWS.length - 1;
    const moves: Record<string, number> = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last };
    const to = moves[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setAt(to);
    tabs.current[to]?.focus();
  };
  if (!view) return null;

  return (
    <section id="dashboard" className="border-t border-white/[0.07] px-7 py-24">
      <div className="mx-auto max-w-7xl">
        <motion.div {...rise}>
          <span className="eyebrow eyebrow-ember">The dashboard</span>
          <h2 className="display mt-6 text-[clamp(34px,5vw,60px)]">
            See what it did.
            <br />
            <span className="dim">And what it cost.</span>
          </h2>
          <p className="mt-5 max-w-2xl text-muted">
            Every run, finding and dollar, served by the agent itself from a file on your own disk. Recording is off until you
            turn it on, and nothing can be read without signing in.
          </p>
        </motion.div>

        <motion.div {...rise} className="mt-12">
          <div role="tablist" aria-label="Dashboard pages" onKeyDown={onKeyDown} className="flex overflow-x-auto border border-white/[0.08] bg-white/[0.02]">
            {VIEWS.map((v, i) => (
              <button
                key={v.label}
                ref={(el) => {
                  tabs.current[i] = el;
                }}
                type="button"
                role="tab"
                id={`tour-tab-${i}`}
                aria-selected={i === at}
                aria-controls="tour-panel"
                tabIndex={i === at ? 0 : -1}
                onClick={() => setAt(i)}
                className={`shrink-0 border-b-2 px-5 py-3.5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white/50 ${
                  i === at ? 'border-accentWarm text-text' : 'border-transparent text-white/55 hover:text-white/85'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
          <div id="tour-panel" role="tabpanel" aria-labelledby={`tour-tab-${at}`} className="border border-t-0 border-white/[0.08] bg-[rgb(11_11_14)]">
            <div className="grid grid-cols-1 gap-x-10 gap-y-2 p-7 lg:grid-cols-[1fr_1.4fr]">
              <h3 className="text-xl font-semibold">{view.question}</h3>
              <p className="text-sm leading-relaxed text-muted">{view.text}</p>
            </div>
            <img src={view.image} alt={view.alt} width={2040} height={1275} loading="lazy" className="block h-auto w-full border-t border-white/[0.08]" />
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 text-xs text-muted">
            <span>The real dashboard, filled with sample data.</span>
            <Link to="/github#dashboard" className="inline-flex items-center gap-2 font-semibold uppercase tracking-[0.18em] hover:text-text">
              Turn it on <ArrowRight size={14} aria-hidden />
            </Link>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
