import { ArrowLeftRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Cards, Section } from '../../components/GuideBits';
import { MATCHES, NOT_YET } from './lib/from-claude';

export function FromClaudeSection() {
  return (
    <Section
      id="claude-code"
      Icon={ArrowLeftRight}
      eyebrow="Coming from Claude Code"
      title="What carries over, and what does not"
      lead="If your team uses Claude Code on GitHub, most of what you have written works here or has a close match."
    >
      <div className="overflow-x-auto rounded-xl border border-white/[0.08]">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="border-b border-white/[0.08] text-muted">
              <th scope="col" className="px-5 py-3 font-medium">Claude Code</th>
              <th scope="col" className="px-5 py-3 font-medium">Forge</th>
              <th scope="col" className="px-5 py-3 font-medium">What to know</th>
            </tr>
          </thead>
          <tbody>
            {MATCHES.map((m) => (
              <tr key={m.claude} className="border-b border-white/[0.05] align-top last:border-0">
                <th scope="row" className="px-5 py-3.5 font-mono text-[13px] font-normal text-white/80">{m.claude}</th>
                <td className="px-5 py-3.5">
                  <Link to={m.to} className="font-mono text-[13px] text-[rgb(var(--syn-keyword))] underline-offset-4 hover:underline">
                    {m.forge}
                  </Link>
                </td>
                <td className="px-5 py-3.5 leading-relaxed text-muted">{m.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3 className="mb-4 mt-10 text-lg font-semibold">What Forge does not do yet</h3>
      <Cards items={NOT_YET} />
    </Section>
  );
}
