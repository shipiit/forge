import { Plug } from 'lucide-react';
import { Code } from '../../components/Code';
import { Section, Triggers } from '../../components/GuideBits';

export function McpSection() {
  return (
    <Section
      id="mcp"
      Icon={Plug}
      eyebrow="MCP"
      title="Tools from your other systems"
      lead="Forge can read the ticket a change is about, or look something up in your docs, through MCP servers reachable over HTTPS. Whoever runs Forge defines them; a repository can only pick by name."
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Code
          label="FORGE_MCP_SERVERS, or the mcp-servers input"
          lang="yaml"
          code={`linear:
  url: https://mcp.example.com/mcp
  headers: { Authorization: "Bearer \${LINEAR_TOKEN}" }
  tools: [get_issue, list_comments]   # only these
  repos: [my-org/*]                   # required on the App`}
        />
        <Code label=".github/agent.yml" lang="yaml" code={`mcp: [linear]`} />
      </div>
      <div className="mt-6">
        <Triggers
          rows={[
            ['Fixes, answers, follow-ups', 'Use the servers the repository picked. A routine names its own.'],
            ['Reviews, new issues', 'Never get these tools, and neither does a routine set off by somebody without write access.'],
            ['Credentials', 'Come from the environment, never from the file. Arguments that contain one Forge holds are refused.'],
          ]}
        />
      </div>
      <p className="mt-5 max-w-3xl text-sm leading-relaxed text-muted">
        These runs still read text anybody can write, so list tools that read, and think twice about ones that write.{' '}
        <code className="text-white/70">forge doctor</code> shows what is defined.
      </p>
    </Section>
  );
}
