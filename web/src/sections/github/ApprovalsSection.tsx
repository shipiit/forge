import { BadgeCheck } from 'lucide-react';
import { Code } from '../../components/Code';
import { Section, Triggers } from '../../components/GuideBits';

export function ApprovalsSection() {
  return (
    <Section
      id="approvals"
      Icon={BadgeCheck}
      eyebrow="Approvals and signed commits"
      title="Say which changes need a person"
      lead="With a policy on your default branch, each review ends in a check that says yes, or lists every reason somebody has to look. Without one, Forge never approves anything."
    >
      <Code
        label=".github/agent.yml, on the default branch"
        lang="yaml"
        code={`approvals:
  mode: check            # check: only report · approve: really approve
  max_lines: 200         # above this, a person looks (at most 1000)
  paths: [docs/**]       # optional: nothing outside these
  protected: [src/auth/**]
  rules:                 # optional: stricter for some folders
    - paths: [src/billing/**]
      people: 2          # this many have to approve
    - paths: [src/api/**]
      max_lines: 50
  questions:             # optional: a person looks unless every answer is no
    - Does it change how prices are computed?
    - Does it remove or weaken a test?

signed_commits: true     # push through GitHub's API, which signs the commits`}
      />
      <div className="mt-6">
        <Triggers
          rows={[
            ['It says yes when', 'the review covered the whole change and found nothing above info, the author is a person with write access, and it is within your limits.'],
            ['It always says no to', 'forks, drafts, anything Forge wrote itself, .github/, CODEOWNERS, and the files its review rules come from.'],
            ['rules', 'Every rule that covers a changed file applies, so a rule can only make it stricter. One that cannot be read means a person has to look.'],
            ['questions', 'Up to ten of your own. The model answers them about a change nothing else speaks against. Yes, unsure or no answer means a person has to look.'],
            ['A person approves', 'The check goes green once enough people with write access approve the current commit. The author and Forge do not count. It goes red when somebody asks for changes.'],
            ['mode: approve', 'Approves the exact commit it read, and withdraws that when anything is pushed or the base branch changes.'],
            ['signed_commits: true', 'Commits show as Verified and pass a “Require signed commits” rule. Needs the App or github-actions, not a personal token.'],
          ]}
        />
      </div>
      <p className="mt-5 max-w-3xl text-sm leading-relaxed text-muted">
        Start with <code className="text-white/70">check</code> and watch it for a while. A model decides whether there are
        findings, and the change it reads can try to talk it out of them, so keep{' '}
        <code className="text-white/70">approve</code> for changes where a wrong yes is cheap to undo. The check needs{' '}
        <code className="text-white/70">checks: write</code>; to stop a merge, make it a required one. A workflow also needs{' '}
        <code className="text-white/70">{'pull_request_review: { types: [submitted, dismissed] }'}</code> to notice when a person
        approves.
      </p>
    </Section>
  );
}
