import {
  ArrowLeftRight,
  BadgeCheck,
  Blocks,
  BookOpen,
  Building2,
  CalendarClock,
  FlaskConical,
  Gauge,
  Github,
  History,
  LayoutDashboard,
  LifeBuoy,
  MessageSquare,
  Plug,
  RefreshCw,
  Rocket,
  ScanSearch,
  Search,
  Server,
  ShieldAlert,
  SlidersHorizontal,
  Wand2,
  Wrench,
} from "lucide-react";
import type { NavGroup } from "./NavMenu";

export const CAPABILITIES: NavGroup[] = [
  {
    heading: "On your issues & PRs",
    items: [
      {
        label: "Fix an issue",
        to: "/github#fix",
        desc: "Root cause, code change, tests, and a PR that closes it.",
        Icon: Wrench,
      },
      {
        label: "Review a pull request",
        to: "/github#review",
        desc: "Inline findings scoped strictly to the changed lines.",
        Icon: Search,
      },
      {
        label: "Findings with proof",
        to: "/github#proof",
        desc: "A second vendor checks them, a test reproduces them.",
        Icon: FlaskConical,
      },
      {
        label: "Security review",
        to: "/github#security",
        desc: "CWE-tagged findings with suggested fixes and live CVEs.",
        Icon: ShieldAlert,
      },
      {
        label: "Whole-repo audit",
        to: "/github#audit",
        desc: "Follow untrusted input to dangerous sinks, repo-wide.",
        Icon: ScanSearch,
      },
    ],
  },
  {
    heading: "Running continuously",
    items: [
      {
        label: "Look after a PR",
        to: "/github#steward",
        desc: "/steward fixes CI, answers reviews, resolves conflicts.",
        Icon: LifeBuoy,
      },
      {
        label: "Approval policy",
        to: "/github#approvals",
        desc: "Say which changes need a person, or two. Signed commits.",
        Icon: BadgeCheck,
      },
      {
        label: "Change history",
        to: "/github#history",
        desc: "A documented entry per commit, opened as a PR.",
        Icon: History,
      },
      {
        label: "Schedules & routines",
        to: "/schedules",
        desc: "Cron, on-demand, or on any repository event.",
        Icon: CalendarClock,
      },
      {
        label: "Auto-fix failing CI",
        to: "/github#ci",
        desc: "Reads the logs, pushes a fix, bounded to 2 tries.",
        Icon: RefreshCw,
      },
      {
        label: "Answer @mentions",
        to: "/github#mentions",
        desc: "Explains code, or pushes a follow-up commit.",
        Icon: MessageSquare,
      },
    ],
  },
];

export const SETUP: NavGroup[] = [
  {
    heading: "Get started",
    items: [
      {
        label: "Generate a workflow",
        to: "/builder",
        desc: "Answer a few questions, download the file. Live preview.",
        Icon: Wand2,
      },
      {
        label: "Quickstart",
        to: "/github#quickstart",
        desc: "Try it locally in two minutes — no key needed.",
        Icon: Rocket,
      },
      {
        label: "Coming from Claude Code",
        to: "/github#claude-code",
        desc: "What carries over, and what has another name.",
        Icon: ArrowLeftRight,
      },
      {
        label: "Install as a GitHub App",
        to: "/github#install",
        desc: "Permissions, webhook, deploy — every step.",
        Icon: Github,
      },
      {
        label: "GitHub Action",
        to: "/github#action",
        desc: "No server. Every input, with copyable recipes.",
        Icon: Rocket,
      },
      {
        label: "Configuration",
        to: "/github#config",
        desc: "agent.yml, env vars, filters, instruction files.",
        Icon: SlidersHorizontal,
      },
      {
        label: "Skills",
        to: "/github#skills",
        desc: "Built-in prompt packs, or define your own.",
        Icon: Blocks,
      },
    ],
  },
  {
    heading: "For teams",
    items: [
      {
        label: "Dashboard",
        to: "/github#dashboard",
        desc: "Runs, findings, tools and spend, served by the agent.",
        Icon: LayoutDashboard,
      },
      {
        label: "MCP tools",
        to: "/github#mcp",
        desc: "Let fixes read your tracker and docs.",
        Icon: Plug,
      },
      {
        label: "Whole-organization setup",
        to: "/github#org",
        desc: "Roll out across every repo at once.",
        Icon: Building2,
      },
      {
        label: "Enterprise Server",
        to: "/github#ghes",
        desc: "Self-hosted GitHub, same features.",
        Icon: Server,
      },
      {
        label: "Cost control",
        to: "/github#cost",
        desc: "Prompt caching, budgets, and what a run really costs.",
        Icon: Gauge,
      },
      {
        label: "Examples",
        to: "/examples",
        desc: "Real output from live repositories.",
        Icon: BookOpen,
      },
    ],
  },
];
