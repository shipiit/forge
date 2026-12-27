import { LifeBuoy } from 'lucide-react';
import { Code } from '../../components/Code';
import { Section, Triggers } from '../../components/GuideBits';

export function StewardSection() {
  return (
    <Section
      id="steward"
      Icon={LifeBuoy}
      eyebrow="Looking after a pull request"
      title="/steward keeps it ready to merge"
      lead="Comment /steward on a pull request and Forge looks after it until it is merged, closed, or somebody stops it. It never merges, approves or force-pushes, and never works on a fork's branch."
    >
      <Triggers
        rows={[
          ['CI fails', 'Reads the logs and pushes a fix, at most twice in a row before it asks for a person.'],
          ['A reviewer with write access comments', 'Makes the change, answers in the thread, and says so when it disagrees.'],
          ['The base branch conflicts', 'Merges the base in, resolves it and runs the tests. A conflict it did not resolve is never pushed.'],
          ['/steward stop', 'Ends it, also in the middle of a run. It does not start again by itself.'],
        ]}
      />
      <h3 className="mt-10 text-lg font-semibold">Without being asked</h3>
      <p className="mb-4 mt-2 max-w-3xl text-sm leading-relaxed text-muted">
        <code className="text-white/70">steward_auto</code> puts pull requests in its care when they open. It is off until you
        set it, and applies only to branches in your repository. A draft waits until it is ready for review. Listed bots are
        different: Forge leaves their pull requests alone until a check fails.
      </p>
      <Code
        label=".github/agent.yml"
        lang="yaml"
        code={`steward_auto:
  people: true                 # those opened by people with write access
  bots: [dependabot, renovate] # those of these bots, once a check fails

steward_reviewers: [coderabbitai, cursor] # review bots whose findings it answers`}
      />
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">
        Forge checks each finding of a bot in <code className="text-white/70">steward_reviewers</code> against the code, fixes what
        is really wrong, and says why in the thread when a finding does not hold. It ignores a bot&rsquo;s summaries and replies, so two
        bots never talk in circles. Dependabot stops rebasing a pull request once somebody else has pushed to it. From then on Forge
        resolves its conflicts.
      </p>
      <div className="mt-8">
        <Code
          label="the Action needs these events, and one job at a time per branch"
          lang="yaml"
          code={`on:
  pull_request: { types: [opened, synchronize, reopened, ready_for_review, closed] }
  pull_request_review: { types: [submitted, dismissed] }
  push: { branches: [main] }          # notices new conflicts
  workflow_run: { workflows: [CI], types: [completed] }
concurrency:
  group: forge-\${{ github.event.pull_request.number || github.event.issue.number || github.event.workflow_run.head_branch || github.ref }}`}
        />
      </div>
      <p className="mt-5 max-w-3xl text-sm leading-relaxed text-muted">
        In a workflow, give it your App&rsquo;s <code className="text-white/70">app-id</code> and{' '}
        <code className="text-white/70">private-key</code> too: GitHub starts no workflow for a commit pushed with{' '}
        <code className="text-white/70">GITHUB_TOKEN</code>, so your CI would not run on its fixes. It hands over after{' '}
        <code className="text-white/70">steward_max_pushes</code> commits (10), and{' '}
        <code className="text-white/70">steward: false</code> turns it off for a repository.
      </p>
    </Section>
  );
}
