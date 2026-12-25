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
          ['/steward stop', 'Ends it, also in the middle of a run.'],
        ]}
      />
      <div className="mt-6">
        <Code
          label="the Action needs these events, and one job at a time per branch"
          lang="yaml"
          code={`on:
  pull_request_review: { types: [submitted] }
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
