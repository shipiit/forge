import { FlaskConical } from 'lucide-react';
import { Code } from '../../components/Code';
import { Cards, Section } from '../../components/GuideBits';

export function ProofSection() {
  return (
    <Section
      id="proof"
      Icon={FlaskConical}
      eyebrow="Findings with proof"
      title="Three checks between a suspicion and a comment"
      lead="The first is always on. The other two cost extra model calls, inside the run's spend cap, so you choose them."
    >
      <Cards
        items={[
          { t: 'The quote is checked', d: 'Each finding quotes the code it is about, and Forge compares that with the file. One whose quote is not there is posted with a warning, and the verifier is told. Always on.' },
          { t: 'Another model verifies', d: 'A different provider checks what the first one found. When it cannot be used the review says so, and the first model verifies as before.' },
          { t: 'The finding is reproduced', d: 'A small test for up to three critical or high findings, run in two clean checkouts. “Reproduced” means it failed with the change and passed without it, and the test is in the comment.' },
        ]}
      />
      <div className="mt-6">
        <Code
          label=".github/agent.yml"
          lang="yaml"
          code={`verify_provider: openai     # its key must be set as well
verify_model: gpt-4.1       # optional, else that provider's default
prove_findings: true`}
        />
      </div>
      <p className="mt-5 max-w-3xl text-sm leading-relaxed text-muted">
        Reproducing runs the pull request&rsquo;s code, in the same sandbox as every other command and without credentials. A
        fork&rsquo;s code runs only where the sandbox really isolates it. A finding nobody reproduced is posted all the same.
      </p>
    </Section>
  );
}
