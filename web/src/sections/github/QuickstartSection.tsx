import { Rocket } from 'lucide-react';
import { Code } from '../../components/Code';
import { Tabs } from '../../components/Tabs';
import { Section } from '../../components/GuideBits';
import { ProviderSetup } from '../../components/ProviderSetup';

export function QuickstartSection() {
  return (
    <Section
      id="quickstart"
      Icon={Rocket}
      eyebrow="Quick start"
      title="Two commands and it runs"
      lead="forge setup asks which model to use and where to run, then checks that it answers. forge start runs the GitHub App and the dashboard, and its page creates the App for you."
    >
      <Tabs
        ariaLabel="Quick start"
        tabs={[
          {
            id: 'start',
            label: 'Set it up',
            hint: 'Your credentials go into a file only you can read, and are never shown on screen.',
            content: (
              <Code
                label="bash"
                lang="bash"
                code={`git clone https://github.com/shipiit/forge.git && cd forge
npm install && npm run build && npm link

forge setup                  # model, place, credentials, and a check that it works
forge start                  # the GitHub App and the dashboard, on localhost:3000
forge start --org your-org   # the same, with the App owned by an organization

# or, inside any repository: choose "GitHub Actions" and it writes the workflow
cd ~/code/my-repo && forge setup`}
              />
            ),
          },
          {
            id: 'local',
            label: 'Try it without a key',
            hint: 'No credentials at all — the fake provider replays a scripted run so you can see the loop end to end.',
            content: (
              <Code
                label="bash"
                lang="bash"
                code={`git clone https://github.com/shipiit/forge.git && cd forge
npm install && npm run build && npm test

forge fix --repo /path/to/repo \\
  --task "fix the failing login test" --provider fake`}
              />
            ),
          },
          {
            id: 'key',
            label: 'Every provider',
            hint: 'What each provider needs, for the terminal, the Action and the App.',
            content: (
              <div>
                <Code
                  label="forge setup"
                  lang="bash"
                  code={`forge setup     # choose a provider, paste your key
forge doctor    # what is configured, and what is missing
forge models    # every model you can use today, with prices

forge fix --repo . --task "…"`}
                />
                <div className="mt-4">
                  <ProviderSetup />
                </div>
              </div>
            ),
          },
          {
            id: 'cli',
            label: 'Every CLI command',
            hint: 'The same engine the Action and App run, driven from your terminal.',
            content: (
              <Code
                label="bash"
                lang="bash"
                code={`forge setup                    # step by step: model, place, credentials, check
forge start                    # run the GitHub App and the dashboard
forge models                   # the models each provider offers today
forge doctor                   # what is configured, and what is missing
forge skills                   # list built-in and repo skills

forge fix --repo . --task "…"  # investigate, edit, test, show the diff
forge run --repo . --skill code-review --task "check the auth path"
forge run --repo . --skill document --write   # allow edits`}
              />
            ),
          },
        ]}
      />
    </Section>
  );
}
