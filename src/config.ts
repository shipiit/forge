import { parseFilters, type TriggerFilter } from './github/filters.js';
import { parseRoutines, type Routine } from './routines.js';
import { NO_APPROVALS, parseApprovals, type ApprovalPolicy } from './github/approval.js';
import { NO_STEWARD_AUTO, parseStewardAuto, type StewardAuto } from './github/steward.js';
import { DEFAULT_BRANCH_PREFIX, parseBranch, parseBranchPrefix, parseNames } from './github/names.js';
import { NO_CAP, parseCap } from './util/budget.js';
import type { FindingIssueMode } from './github/findingIssues.js';
import type { ReviewFinding } from './github/review.js';
import type { BlockLevel } from './scan/report.js';

/** Per-repository configuration, read from `.github/agent.yml` (all optional). */
export interface ForgeConfig {
  /** Provider-specific model id override. */
  model?: string;
  /** Label that triggers a fix. */
  triggerLabel: string;
  /** Account whose assignment to an issue triggers a fix. */
  assigneeTrigger?: string;
  /** Branch fixes start from and are opened against. Undefined means the default branch. */
  baseBranch?: string;
  /** How the branches Forge makes begin. */
  branchPrefix: string;
  /** Bots that may start work with a comment, by exact name. */
  allowedBots: string[];
  /** Whose comments the model reads. An empty first list means every person. */
  includeCommentsBy: string[];
  excludeCommentsBy: string[];
  /** Mention handle that addresses the agent, e.g. "@shipit-forge". */
  triggerPhrase: string;
  /** When to attempt a fix: on the trigger label, on every opened issue, or never. */
  autoFix: 'label' | 'opened' | 'off';
  /** When to review PRs: every PR, only when invited/commanded, or never. */
  autoReview: 'always' | 'requested' | 'off';
  /** Review cadence, mirroring Claude Code's per-repo Review Behavior. */
  reviewBehavior: 'opened' | 'every_push' | 'manual';
  /** Explicit test command override (else auto-detected). */
  testCommand?: string;
  /** Review thoroughness. */
  reviewDepth: 'light' | 'standard' | 'deep';
  /** Another provider to check findings with, and its model. Empty means the run's own. */
  verifyProvider?: string;
  verifyModel?: string;
  /** Try to reproduce serious findings by running code with and without the change. */
  proveFindings: boolean;
  /** When a pull request may go in without a person. Set by the repository only. */
  approvals: ApprovalPolicy;
  /** Push through GitHub's API, which signs the commits. */
  signedCommits: boolean;
  /** MCP servers this repository uses, by name. Undefined when it does not say. */
  mcp?: string[];
  /** Globs to ignore when reviewing/searching. */
  ignorePaths: string[];
  /** Optional path (in the repo) to a SARIF file to ingest during review. */
  sarifPath?: string;
  /** Max low-severity inline comments per review; -1 disables the cap. */
  maxNits: number;
  /** Per-run agent iteration cap (Claude Code's --max-turns). */
  maxIterations: number;
  /** Conditions an event must satisfy before a run starts. */
  filters: TriggerFilter[];
  /** Maintain a change-history document from merged work. */
  historyEnabled: boolean;
  /** Path of the change-history document (single mode) or its directory (per_commit). */
  historyPath: string;
  /**
   * `single` keeps one running document; `per_commit` writes a new file per
   * change, named after it, into `historyPath` treated as a directory.
   */
  historyMode: 'single' | 'per_commit';
  /** Whether `/steward` may put Forge in charge of keeping a pull request ready to merge. */
  steward: boolean;
  /** Whose pull requests it looks after without being asked. */
  stewardAuto: StewardAuto;
  /** Review bots whose findings the steward answers. */
  stewardReviewers: string[];
  /** Commits a steward may push to one pull request before it hands over to a person. */
  stewardMaxPushes: number;
  /** Saved agent configurations plus their triggers. */
  routines: Routine[];
  /** USD ceiling for a single run. Infinity means no cap. */
  spendCapPerRunUsd: number;
  /** USD this repository may spend in a calendar month (UTC). Infinity means no cap. */
  spendCapPerMonthUsd: number;
  /** USD that may be spent on one pull request. Infinity means no cap. */
  spendCapPerPullUsd: number;
  /** Runs allowed per repository per hour. 0 or less means no limit. */
  maxRunsPerHour: number;
  /** Show progress in the comment that says work began, until it becomes the answer. */
  liveProgress: boolean;
  /** Print the token/spend footer under the agent's comments. */
  showCost: boolean;
  /** Scan for committed credentials on every pull request. */
  secretScan: boolean;
  /** Run the source-code security rules alongside the credential scan. */
  codeScan: boolean;
  /** Check changed lockfiles for vulnerable, malicious or unverifiable packages (queries OSV.dev). */
  depScan: boolean;
  /** Run installed third-party scanners (semgrep, gitleaks, trivy, osv-scanner, bandit, checkov) on /audit. */
  externalScanners: boolean;
  /** Audit slices from another repository, as owner/repo@<commit SHA>. Empty uses the built-ins. */
  auditSkills: string;
  /** Lowest severity that fails the scan's check run. 'none' never blocks. */
  scanBlockOn: BlockLevel;
  /** Turn findings into issues: off, one rollup issue, or one issue each. */
  findingsToIssues: FindingIssueMode;
  /** Findings below this severity never become issues. */
  findingsMinSeverity: ReviewFinding['severity'];
  /** Ceiling on issues opened by a single run. */
  findingsMaxIssues: number;
}

const REVIEW_BEHAVIORS = ['opened', 'every_push', 'manual'] as const;

/** Defaults, seeded from environment variables (so ops can set org-wide defaults). */
export function defaultConfig(env: NodeJS.ProcessEnv = process.env): ForgeConfig {
  return {
    model: env.FORGE_MODEL || undefined,
    triggerLabel: env.FORGE_TRIGGER_LABEL || 'agent-fix',
    assigneeTrigger: env.FORGE_ASSIGNEE_TRIGGER || undefined,
    baseBranch: undefined,
    branchPrefix: parseBranchPrefix(env.FORGE_BRANCH_PREFIX) ?? DEFAULT_BRANCH_PREFIX,
    allowedBots: [],
    includeCommentsBy: [],
    excludeCommentsBy: [],
    triggerPhrase: (env.FORGE_DISPLAY_HANDLE || '@shipit-forge').toLowerCase(),
    autoFix: (env.FORGE_AUTO_FIX as ForgeConfig['autoFix']) || 'label',
    autoReview: (env.FORGE_AUTO_REVIEW as ForgeConfig['autoReview']) || 'always',
    reviewBehavior: (env.FORGE_REVIEW_BEHAVIOR as ForgeConfig['reviewBehavior']) || 'every_push',
    testCommand: env.FORGE_TEST_COMMAND || undefined,
    reviewDepth: (env.FORGE_REVIEW_DEPTH as ForgeConfig['reviewDepth']) || 'standard',
    verifyProvider: env.FORGE_VERIFY_PROVIDER || undefined,
    verifyModel: env.FORGE_VERIFY_MODEL || undefined,
    proveFindings: env.FORGE_PROVE_FINDINGS === '1' || env.FORGE_PROVE_FINDINGS === 'true',
    approvals: NO_APPROVALS,
    signedCommits: env.FORGE_SIGNED_COMMITS === '1' || env.FORGE_SIGNED_COMMITS === 'true',
    ignorePaths: [],
    sarifPath: env.FORGE_SARIF_PATH || undefined,
    maxNits: Number(env.FORGE_MAX_NITS ?? 5),
    maxIterations: Number(env.MAX_ITERATIONS || 25),
    filters: [],
    historyEnabled: env.FORGE_HISTORY === '1',
    historyPath: env.FORGE_HISTORY_PATH || 'docs/CHANGE-HISTORY.md',
    historyMode: (env.FORGE_HISTORY_MODE as ForgeConfig['historyMode']) || 'single',
    steward: env.FORGE_STEWARD !== '0' && env.FORGE_STEWARD !== 'false',
    stewardAuto: env.FORGE_STEWARD_AUTO === '1' || env.FORGE_STEWARD_AUTO === 'true' ? { people: true, bots: [] } : NO_STEWARD_AUTO,
    stewardReviewers: [],
    stewardMaxPushes: 10,
    routines: [],
    spendCapPerRunUsd: parseCap(env.FORGE_SPEND_CAP_RUN),
    spendCapPerMonthUsd: NO_CAP,
    spendCapPerPullUsd: parseCap(env.FORGE_SPEND_CAP_PULL),
    maxRunsPerHour: Number(env.FORGE_MAX_RUNS_PER_HOUR ?? 0),
    liveProgress: env.FORGE_LIVE_PROGRESS !== '0' && env.FORGE_LIVE_PROGRESS !== 'false',
    // Off unless asked for. What a run cost is business information — how much
    // a team spends on review, and by inference how much code it is shipping —
    // and it was being printed under every comment on every public repository
    // by default. Set FORGE_SHOW_COST=1 (or `show_cost: true`) to see it.
    showCost: env.FORGE_SHOW_COST === '1' || env.FORGE_SHOW_COST === 'true',
    // On by default: a committed credential is the one finding whose cost of
    // being missed is unbounded, and the scan is free.
    secretScan: env.FORGE_SECRET_SCAN !== '0' && env.FORGE_SECRET_SCAN !== 'false',
    codeScan: env.FORGE_CODE_SCAN !== '0' && env.FORGE_CODE_SCAN !== 'false',
    depScan: env.FORGE_DEP_SCAN !== '0' && env.FORGE_DEP_SCAN !== 'false',
    externalScanners: env.FORGE_EXTERNAL_SCANNERS !== '0' && env.FORGE_EXTERNAL_SCANNERS !== 'false',
    auditSkills: env.FORGE_AUDIT_SKILLS ?? '',
    scanBlockOn: (env.FORGE_SCAN_BLOCK_ON as BlockLevel) || 'high',
    findingsToIssues: (env.FORGE_FINDINGS_TO_ISSUES as FindingIssueMode) || 'off',
    findingsMinSeverity: (env.FORGE_FINDINGS_MIN_SEVERITY as ReviewFinding['severity']) || 'high',
    findingsMaxIssues: Number(env.FORGE_FINDINGS_MAX_ISSUES ?? 10),
  };
}

/**
 * Merge a raw (untrusted) config object from `.github/agent.yml` over the
 * defaults, validating enum fields and ignoring anything unrecognized so a
 * malformed repo config can never crash the app.
 */
export function mergeConfig(raw: unknown, base: ForgeConfig = defaultConfig()): ForgeConfig {
  const r = (raw ?? {}) as Record<string, unknown>;
  const enumOr = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
    typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  const intOr = (v: unknown, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : fallback;

  return {
    model: typeof r.model === 'string' ? r.model : base.model,
    triggerLabel: typeof r.trigger_label === 'string' ? r.trigger_label : base.triggerLabel,
    assigneeTrigger: typeof r.assignee_trigger === 'string' && r.assignee_trigger.trim() ? r.assignee_trigger.trim() : base.assigneeTrigger,
    baseBranch: parseBranch(r.base_branch) ?? base.baseBranch,
    branchPrefix: parseBranchPrefix(r.branch_prefix) ?? base.branchPrefix,
    allowedBots: parseNames(r.allowed_bots) ?? base.allowedBots,
    includeCommentsBy: parseNames(r.include_comments_by_actor) ?? base.includeCommentsBy,
    excludeCommentsBy: parseNames(r.exclude_comments_by_actor) ?? base.excludeCommentsBy,
    triggerPhrase:
      typeof r.trigger_phrase === 'string' && r.trigger_phrase.trim()
        ? r.trigger_phrase.trim().toLowerCase()
        : base.triggerPhrase,
    autoFix: enumOr(r.auto_fix, ['label', 'opened', 'off'] as const, base.autoFix),
    autoReview: enumOr(r.auto_review, ['always', 'requested', 'off'] as const, base.autoReview),
    reviewBehavior: enumOr(r.review_behavior, REVIEW_BEHAVIORS, base.reviewBehavior),
    testCommand: typeof r.test_command === 'string' ? r.test_command : base.testCommand,
    reviewDepth: enumOr(r.review_depth, ['light', 'standard', 'deep'] as const, base.reviewDepth),
    verifyProvider: typeof r.verify_provider === 'string' ? r.verify_provider.trim().toLowerCase() : base.verifyProvider,
    verifyModel: typeof r.verify_model === 'string' ? r.verify_model.trim() : base.verifyModel,
    proveFindings: typeof r.prove_findings === 'boolean' ? r.prove_findings : base.proveFindings,
    approvals: r.approvals !== undefined ? parseApprovals(r.approvals) : base.approvals,
    signedCommits: typeof r.signed_commits === 'boolean' ? r.signed_commits : base.signedCommits,
    mcp: Array.isArray(r.mcp) ? r.mcp.filter((n): n is string => typeof n === 'string') : base.mcp,
    ignorePaths: Array.isArray(r.ignore_paths)
      ? r.ignore_paths.filter((p): p is string => typeof p === 'string')
      : base.ignorePaths,
    sarifPath: typeof r.sarif_path === 'string' ? r.sarif_path : base.sarifPath,
    maxNits: intOr(r.max_nits, base.maxNits),
    maxIterations: Math.max(1, intOr(r.max_iterations, base.maxIterations)),
    filters: r.filters !== undefined ? parseFilters(r.filters) : base.filters,
    historyEnabled: typeof r.history === 'boolean' ? r.history : base.historyEnabled,
    historyPath: typeof r.history_path === 'string' ? r.history_path : base.historyPath,
    historyMode: enumOr(r.history_mode, ['single', 'per_commit'] as const, base.historyMode),
    steward: typeof r.steward === 'boolean' ? r.steward : base.steward,
    stewardAuto: r.steward_auto !== undefined ? parseStewardAuto(r.steward_auto) : base.stewardAuto,
    stewardReviewers: parseNames(r.steward_reviewers) ?? base.stewardReviewers,
    stewardMaxPushes: Math.max(1, intOr(r.steward_max_pushes, base.stewardMaxPushes)),
    routines: r.routines !== undefined ? parseRoutines(r.routines) : base.routines,
    spendCapPerRunUsd:
      typeof r.spend_cap_per_run_usd === 'number' && r.spend_cap_per_run_usd > 0
        ? r.spend_cap_per_run_usd
        : base.spendCapPerRunUsd,
    spendCapPerMonthUsd:
      typeof r.spend_cap_per_month_usd === 'number' && r.spend_cap_per_month_usd > 0 ? r.spend_cap_per_month_usd : base.spendCapPerMonthUsd,
    spendCapPerPullUsd:
      typeof r.spend_cap_per_pull_usd === 'number' && r.spend_cap_per_pull_usd > 0 ? r.spend_cap_per_pull_usd : base.spendCapPerPullUsd,
    maxRunsPerHour: intOr(r.max_runs_per_hour, base.maxRunsPerHour),
    liveProgress: typeof r.live_progress === 'boolean' ? r.live_progress : base.liveProgress,
    showCost: typeof r.show_cost === 'boolean' ? r.show_cost : base.showCost,
    secretScan: typeof r.secret_scan === 'boolean' ? r.secret_scan : base.secretScan,
    codeScan: typeof r.code_scan === 'boolean' ? r.code_scan : base.codeScan,
    depScan: typeof r.dep_scan === 'boolean' ? r.dep_scan : base.depScan,
    externalScanners: typeof r.external_scanners === 'boolean' ? r.external_scanners : base.externalScanners,
    auditSkills: typeof r.audit_skills === 'string' ? r.audit_skills.trim() : base.auditSkills,
    scanBlockOn: enumOr(
      r.scan_block_on,
      ['critical', 'high', 'medium', 'low', 'info', 'none'] as const,
      base.scanBlockOn,
    ),
    findingsToIssues: enumOr(r.findings_to_issues, ['off', 'rollup', 'per_finding'] as const, base.findingsToIssues),
    findingsMinSeverity: enumOr(
      r.findings_min_severity,
      ['critical', 'high', 'medium', 'low', 'info'] as const,
      base.findingsMinSeverity,
    ),
    findingsMaxIssues: Math.max(1, intOr(r.findings_max_issues, base.findingsMaxIssues)),
  };
}
