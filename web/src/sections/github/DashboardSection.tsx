import { LayoutDashboard } from 'lucide-react';
import { Code } from '../../components/Code';
import { Section, Triggers } from '../../components/GuideBits';

export function DashboardSection() {
  return (
    <Section
      id="dashboard"
      Icon={LayoutDashboard}
      eyebrow="Usage dashboard"
      title="Every run, finding and dollar"
      lead="The agent serves the dashboard itself, so there is no address to configure and no other service that holds your data. Recording is off until you switch it on."
    >
      <Code
        label="record, make an account, serve it"
        lang="bash"
        code={`export FORGE_USAGE_DB=.forge/usage.db      # on a server: a persistent disk
npx forge dashboard:user add <name>
npx forge dashboard --db .forge/usage.db    # http://localhost:4300`}
      />
      <div className="mt-6">
        <Triggers
          rows={[
            ['Overview', 'This period against the one before, and what needs a look right now.'],
            ['Runs', 'Every run, and how it worked: what it was given, the files it opened, what it searched, ran and changed. Its pull request or issue is one click away.'],
            ['Findings', 'By severity, rule and file, with the suggested change.'],
            ['Delivered', 'Commits, pull requests and issues day by day, with the run behind each and its cost.'],
            ['Spend', 'By model, work, repository, person, trigger or skill.'],
            ['Tools', 'How often each one fails and why, how long it takes, and what it is used for.'],
          ]}
        />
      </div>
      <p className="mt-5 max-w-3xl text-sm leading-relaxed text-muted">
        Filters live in the address, so a view can be sent to a colleague. Runs and findings export to CSV as filtered.
        Transcripts are kept for 14 days, tool calls and diffs for 90. On a hosted App it is at{' '}
        <code className="text-white/70">/usage</code>.
      </p>

      <h3 className="mt-10 text-sm font-semibold text-text">On a public address</h3>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">
        You can put a sign-in of your own in front of it: Cloudflare Access, an OAuth proxy or a VPN. Leave{' '}
        <code className="text-white/70">/api/github/webhooks</code> open, because GitHub cannot sign in there. Forge refuses
        any delivery that is not signed with your webhook secret.
      </p>

      <h3 className="mt-10 text-sm font-semibold text-text">Who can see it</h3>
      <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
        It holds repository names, logins, pull-request numbers and error messages, so nothing is readable without a
        credential. There are two kinds, because they are for two different things.
      </p>
      <div className="mt-4 max-w-2xl overflow-x-auto">
        <table className="w-full min-w-[480px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-white/[0.08] text-xs uppercase tracking-wider text-muted">
              <th className="py-2 pr-4 font-medium">Credential</th>
              <th className="py-2 pr-4 font-medium">For</th>
              <th className="py-2 pr-4 font-medium">Expires</th>
              <th className="py-2 font-medium">Revocable alone</th>
            </tr>
          </thead>
          <tbody className="text-muted">
            <tr className="border-b border-white/[0.05]">
              <td className="py-2.5 pr-4 text-text">Account</td>
              <td className="py-2.5 pr-4">People</td>
              <td className="py-2.5 pr-4">12h idle, 7 days at most</td>
              <td className="py-2.5">Yes</td>
            </tr>
            <tr>
              <td className="py-2.5 pr-4 text-text">Shared token</td>
              <td className="py-2.5 pr-4">Scripts, CI</td>
              <td className="py-2.5 pr-4">Never</td>
              <td className="py-2.5">No</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="mt-4 max-w-2xl">
        <Code
          label="one account per person who should see it"
          lang="bash"
          code={`npx forge dashboard:user add rahul
# asks for the password at the terminal, with echo off — never as an
# argument, where it lands in ps, in shell history, and in a CI log

npx forge dashboard:user list             # who can sign in, and when they last did
npx forge dashboard:user password rahul   # also signs out every session it had
npx forge dashboard:user remove rahul`}
        />
      </div>
      <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
        A password is stored only as an scrypt hash with its own salt, and a session only as its SHA-256 — a
        copy of the database cannot be replayed as a login. A wrong password and an unknown account give the
        same answer in the same time, because telling them apart is how somebody enumerates accounts, and
        guessing is throttled per username so one account under attack cannot lock out the rest.
      </p>
    </Section>
  );
}
