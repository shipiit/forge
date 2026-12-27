import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight, BadgeCheck, FlaskConical, Plug, Radio, ShieldCheck, Users, type LucideIcon } from 'lucide-react';
import { CAPABILITIES } from './lib/capabilities';
import { POWERS, type PowerIcon } from './lib/powers';
import { rise } from './motion';
import { ScriptPlayer } from './player/ScriptPlayer';

const ICONS: Record<PowerIcon, LucideIcon> = { model: Users, proof: FlaskConical, approve: ShieldCheck, sign: BadgeCheck, plug: Plug, signal: Radio };
const STEWARD = CAPABILITIES.find((c) => c.id === 'steward')?.run ?? [];

const More = ({ to, children }: { to: string; children: string }) => (
  <Link to={to} className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-muted hover:text-text">
    {children} <ArrowRight size={14} aria-hidden />
  </Link>
);

export function Powers() {
  return (
    <section id="beyond" className="border-t border-white/[0.07] px-7 py-24">
      <div className="mx-auto max-w-7xl">
        <motion.div {...rise}>
          <span className="eyebrow eyebrow-ember">Beyond the review</span>
          <h2 className="display mt-6 text-[clamp(34px,5vw,60px)]">
            It stays until the
            <br />
            <span className="dim">pull request is ready.</span>
          </h2>
        </motion.div>

        <motion.div {...rise} className="mt-12 grid grid-cols-1 gap-px overflow-hidden border border-white/[0.08] bg-white/[0.06] lg:grid-cols-2">
          <div className="bg-[rgb(11_11_14)] p-8">
            <h3 className="text-2xl font-semibold">
              Comment <code className="text-accentWarm">/steward</code>
            </h3>
            <p className="mt-3 max-w-lg text-[15px] leading-relaxed text-muted">
              Forge keeps the pull request ready to merge. It fixes failing CI, answers reviews with commits and replies in
              their threads, and resolves conflicts with the base branch. With <code className="text-white/75">steward_auto</code> it
              starts by itself.
            </p>
            <ul className="mt-6 space-y-2.5 text-sm text-white/80">
              {['Never merges, approves or force-pushes', 'Says so when it disagrees with a comment', 'Hands over to a person after ten commits', '/steward stop ends it, even in the middle of a run'].map((t) => (
                <li key={t} className="flex gap-3">
                  <span className="mt-[9px] h-1 w-1 shrink-0 bg-accentWarm/70" aria-hidden />
                  {t}
                </li>
              ))}
            </ul>
            <div className="mt-7">
              <More to="/github#steward">Set it up</More>
            </div>
          </div>
          <div className="min-h-[270px] bg-[rgb(9_9_12)] p-8">
            <ScriptPlayer lines={STEWARD} playKey="steward-feature" />
          </div>
        </motion.div>

        <div className="mt-6 grid grid-cols-1 gap-px overflow-hidden border border-white/[0.08] bg-white/[0.06] md:grid-cols-2 lg:grid-cols-3">
          {POWERS.map((p, i) => {
            const Icon = ICONS[p.icon];
            return (
              <motion.div key={p.id} {...rise} transition={{ ...rise.transition, delay: (i % 3) * 0.07 }} className="flex flex-col bg-[rgb(11_11_14)] p-7">
                <Icon size={20} className="text-accentWarm" aria-hidden />
                <h3 className="mt-5 text-[17px] font-semibold leading-snug">{p.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{p.text}</p>
                <div className="mt-auto pt-5">
                  <pre className="overflow-x-auto border border-white/[0.08] bg-black/30 px-3.5 py-3 font-mono text-[12px] leading-5 text-white/80">{p.setting ?? p.command}</pre>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-white/55">{p.when}</span>
                    <More to={p.to}>Details</More>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
