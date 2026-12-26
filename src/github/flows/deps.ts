import type { Skill } from '../../agent/skills.js';
import type { ToolSelection } from '../../agent/tools/registry.js';
import type { McpServer } from '../../mcp/servers.js';
import type { LLMClient } from '../../providers/types.js';
import type { SecondVerifier } from '../../providers/verifier.js';
import type { Scanner } from '../../scan/index.js';
import type { BlockLevel } from '../../scan/report.js';
import type { RunTracker } from '../../usage/track.js';
import type { RateLimitStore } from '../../util/rateLimit.js';
import type { ApprovalPolicy } from '../approval.js';
import type { FindingIssueMode } from '../findingIssues.js';
import type { OctokitLike } from '../pr.js';
import type { ReviewFinding } from '../review.js';
import type { ReviewDepth } from '../verify.js';
import type { WorkspacePort } from '../workspace.js';
import type { LiveComment } from './live.js';

/** The verifier re-reads named lines; it needs far fewer turns than finding them did. */
export const VERIFY_ITER = 15;
/** The verifier has tools to read any file; the diff is orientation, not the whole story. */
export const MAX_VERIFY_DIFF = 60_000;
export const DISPLAY = process.env.FORGE_DISPLAY_NAME || 'ShipIT Forge';

export interface HandlerDeps {
  octokit: OctokitLike;
  client: LLMClient;
  token: string; // installation token for clone + image download
  log: (msg: string) => void;
  /** Run installed third-party scanners on /audit. Default true. */
  externalScanners?: boolean;
  /** owner/repo@<sha> to take audit slices from; empty uses the built-ins. */
  auditSkills?: string;
  /** How thorough a pull-request review is: one pass, find-then-verify, or three finders then verify. */
  reviewDepth?: ReviewDepth;
  /** Another model for checking findings, or why the one that was chosen cannot be used. */
  verifier?: SecondVerifier;
  /** Try to reproduce serious findings by running code. Off unless asked for. */
  proveFindings?: boolean;
  /** When a pull request may go in without a person. Absent means never. */
  approvals?: ApprovalPolicy;
  /** Run a self-review pass over the fix diff before opening the PR (default true). */
  selfReview?: boolean;
  /** Which deterministic scanners to run. Defaults to all of them. */
  scanners?: Scanner[];
  /** Lowest severity that fails the scan's check run. Defaults to high. */
  scanBlockOn?: BlockLevel;
  /** Optional explicit test command override (from .github/agent.yml). */
  testCommand?: string;
  /** Workspace operations; defaults to real git. Overridden in tests. */
  workspace?: WorkspacePort;
  /** Optional path (in the repo) to a SARIF file to ingest during review. */
  sarifPath?: string;
  /** Agent turns allowed per run (default 25). */
  maxIterations?: number;
  /** Globs a pull-request review leaves out. The scan still covers them. */
  ignorePaths?: string[];
  /** Max low-severity inline comments per review; -1 disables the cap. */
  maxNits?: number;
  /** Extra instructions appended to every system prompt for this run. */
  extraPrompt?: string;
  /** The MCP servers the operator defined, and the ones the repository chose. */
  mcp?: { servers: McpServer[]; wanted: string[] };
  /** Restrict which tools the agent is offered (fewer tools = fewer tokens). */
  toolSelection?: ToolSelection;
  /** Path of the change-history document, or its directory in per_commit mode. */
  historyPath?: string;
  /** `single` appends to one document; `per_commit` writes a file per change. */
  historyMode?: 'single' | 'per_commit';
  /** Commits a steward may push to one pull request (default 10). */
  stewardMaxPushes?: number;
  /** Waits between asking GitHub whether a pull request can merge; replaced in tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Skill to run for this invocation, when the workflow selected one. */
  skillName?: string;
  /** A skill defined in the workflow file rather than committed to the repo. */
  inlineSkill?: Skill;
  /** Extra directory to load committed skills from. */
  skillsPath?: string;
  /** USD ceiling for a single run. Infinity (the default) means no cap. */
  spendCapPerRunUsd?: number;
  /** USD this repository, and the whole server, may spend in a calendar month. */
  spendCapPerMonthUsd?: number;
  serverCapPerMonthUsd?: number;
  /** USD that may be spent on one pull request, over its life. */
  spendCapPerPullUsd?: number;
  /** Do part of the work for another pull request than the one it began on, recorded and capped as that one's. */
  forPull?: (at: { owner: string; repo: string; pullNumber: number }, work: (deps: HandlerDeps) => Promise<void>) => Promise<void>;
  /** How the branches Forge makes begin (default `forge/`). */
  branchPrefix?: string;
  /** Whose comments the model reads. */
  commentsFrom?: { include: string[]; exclude: string[] };
  /** Runs allowed per repository per hour. 0 or less means no limit. */
  maxRunsPerHour?: number;
  /** Where the rate-limit window lives. Defaults to a process-local store. */
  rateLimitStore?: RateLimitStore;
  /** Turn findings into issues: off, one rollup issue, or one issue each. */
  findingsToIssues?: FindingIssueMode;
  /** Findings below this severity never become issues. */
  findingsMinSeverity?: ReviewFinding['severity'];
  /** Ceiling on issues opened by a single run. */
  findingsMaxIssues?: number;
  /** Print the token/spend footer under comments (default true). */
  showCost?: boolean;
  /** Injectable clock, so tests never depend on wall time. */
  now?: () => number;
  /** Show progress in the comment that says work began. Off unless asked for. */
  liveProgress?: boolean;
  /** That comment, while there is one. */
  live?: LiveComment;
  /** Records what this run did. Absent means nothing is being recorded. */
  run?: RunTracker;
}
