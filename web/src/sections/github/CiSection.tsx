import { RefreshCw } from 'lucide-react';
import { Section, Triggers } from '../../components/GuideBits';

export function CiSection() {
  return (
    <Section
      id="ci"
      Icon={RefreshCw}
      eyebrow="Continuous integration"
      title="Fix its own red builds"
      lead="When CI fails on a branch Forge opened, it reads the failing checks and logs, corrects the code, re-runs the suite, and pushes a ci-fix commit."
    >
      <Triggers
        rows={[
          ['check_suite / workflow_run failed', 'Only on forge/* branches, and only twice — then it stops for a human.'],
        ]}
      />
      <p className="mt-6 max-w-3xl text-sm leading-relaxed text-muted">
        The two-attempt bound is deliberate: an unbounded self-correcting loop is exactly how an agent quietly
        spends a fortune overnight. It only touches branches it opened itself. To have it look after
        yours as well, comment <code className="text-white/70">/steward</code> on the pull request.
      </p>
    </Section>
  );
}
