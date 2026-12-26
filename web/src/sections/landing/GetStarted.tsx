import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import { Code } from '../../components/Code';
import { Tabs } from '../../components/Tabs';
import { WAYS } from './lib/get-started';
import { rise } from './motion';

export function GetStarted() {
  return (
    <section id="start" className="scroll-mt-20 border-t border-white/[0.07] px-7 py-24">
      <div className="mx-auto max-w-7xl">
        <motion.div {...rise}>
          <span className="eyebrow eyebrow-ember">Get started</span>
          <h2 className="display mt-6 text-[clamp(34px,5vw,60px)]">
            Three ways to run it.
            <br />
            <span className="dim">All of them yours.</span>
          </h2>
          <p className="mt-5 max-w-2xl text-muted">
            In your CI, on your machine or on your server, with your API key or your own Claude subscription. The same
            engine runs in all three.
          </p>
        </motion.div>
        <motion.div {...rise} className="mt-12">
          <Tabs
            ariaLabel="Ways to run Forge"
            tabs={WAYS.map((way) => ({
              id: way.id,
              label: way.label,
              content: (
                <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
                  <div className="lg:pt-4">
                    <h3 className="text-2xl font-semibold">{way.title}</h3>
                    <p className="mt-3 text-[15px] leading-relaxed text-muted">{way.text}</p>
                    <ol className="mt-7 space-y-4">
                      {way.steps.map((step, i) => (
                        <li key={step} className="flex gap-4 text-[15px]">
                          <span className="font-mono text-[13px] leading-6 text-accentWarm" aria-hidden>
                            {i + 1}
                          </span>
                          {step}
                        </li>
                      ))}
                    </ol>
                    <Link to={way.to} className="mt-8 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-muted hover:text-text">
                      {way.more} <ArrowRight size={14} aria-hidden />
                    </Link>
                  </div>
                  <Code label={way.file} lang={way.lang} code={way.code} />
                </div>
              ),
            }))}
          />
        </motion.div>
      </div>
    </section>
  );
}
