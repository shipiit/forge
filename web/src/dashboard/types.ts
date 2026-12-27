/** What the agent's API answers with (`src/usage/queries`). */

export interface Summary {
  runs: number;
  ok: number;
  failed: number;
  skipped: number;
  running: number;
  usd: number;
  usdUncached: number;
  saved: number;
  inputTokens: number;
  outputTokens: number;
  cacheRead: number;
  cacheWrite: number;
  toolCalls: number;
  toolErrors: number;
  findings: number;
  medianMs: number;
  p95Ms: number;
}

export interface Group {
  key: string;
  runs: number;
  ok: number;
  failed: number;
  skipped: number;
  usd: number;
  usd_uncached: number;
  tokens: number;
  last_at: number;
}

export interface Run {
  id: string;
  started_at: number;
  ended_at: number | null;
  status: string;
  host: string;
  owner: string;
  repo: string;
  surface: string;
  flow: string;
  trigger: string;
  model: string;
  provider: string;
  actor: string | null;
  skill: string | null;
  routine: string | null;
  issue_number: number | null;
  pr_number: number | null;
  iterations: number;
  stopped_by: string | null;
  fell_back_to: string | null;
  error: string | null;
  result_url: string | null;
  input_tokens: number;
  output_tokens: number;
  cache_read: number;
  cache_write: number;
  usd: number;
  usd_uncached: number;
  findings?: number;
}

export interface Turn {
  phase: string;
  idx: number;
  started_at: number;
  latency_ms: number | null;
  input_tokens: number;
  output_tokens: number;
  cache_read: number;
  cache_write: number;
  stop_reason: string | null;
  retries: number;
}

export interface ToolCall {
  phase: string;
  turn_idx: number;
  name: string;
  args_preview: string | null;
  duration_ms: number | null;
  ok: number;
  error: string | null;
  output_bytes: number | null;
}

export interface Finding {
  id: string;
  run_id: string;
  file: string;
  line: number | null;
  start_line: number | null;
  lens: string;
  severity: string;
  category: string | null;
  title: string;
  pre_existing: number;
  posted_inline: number;
  has_fix?: number;
  owner: string;
  repo: string;
  flow: string;
  started_at: number;
  result_url: string | null;
  pr_number: number | null;
}
export interface FindingDetail extends Finding {
  body: string | null;
  suggestion: string | null;
  model: string;
}

export interface Output {
  kind: string;
  ref: string | null;
  url: string | null;
  title: string | null;
  created_at: number;
  run_id: string;
  owner: string;
  repo: string;
  flow: string;
  actor: string | null;
  usd: number;
}
export interface OutputSummary {
  total: number;
  runs: number;
  repos: number;
  people: number;
  usd: number;
}

export interface Artifact {
  id: string;
  kind: string;
  bytes: number;
  created_at: number;
}

export interface RunDetail {
  run: Run;
  turns: Turn[];
  tools: ToolCall[];
  findings: Finding[];
  artifacts: Artifact[];
  outputs: Output[];
}

export interface Page<T> {
  rows: T[];
  total: number;
}

export interface Facets {
  flows: string[];
  skills: string[];
  models: string[];
  repos: string[];
  statuses: string[];
  actors: string[];
  triggers: string[];
}

export interface Tool {
  name: string;
  calls: number;
  errors: number;
  avg_ms: number | null;
  total_ms: number | null;
  p50_ms: number | null;
  p95_ms: number | null;
  max_ms: number | null;
  /** How much its answers added to what the model read. */
  bytes: number | null;
  runs: number;
  last_at: number;
}
export interface ToolBucket {
  bucket: string;
  key: string;
  calls: number;
  errors: number;
  ms: number;
}
export interface ToolUse {
  key: string;
  calls: number;
  errors: number;
}
export interface ToolProblem {
  name: string;
  error: string | null;
  n: number;
  last_at: number;
  run_id: string;
}
export interface ToolFailure {
  name: string;
  phase: string;
  turn_idx: number;
  duration_ms: number | null;
  error: string | null;
  args_preview: string | null;
  run_id: string;
  owner: string;
  repo: string;
  flow: string;
  started_at: number;
}

export interface Attention {
  failures: Array<{ error: string | null; n: number; run_id: string; at: number }>;
  stuck: Array<{ id: string; owner: string; repo: string; flow: string; started_at: number }>;
  critical: Array<{ id: string; title: string; file: string; line: number | null; owner: string; repo: string; pr_number: number | null; started_at: number }>;
  criticalTotal: number;
  tools: Array<{ name: string; calls: number; errors: number }>;
}

export interface Session {
  id: string;
  created_at: number;
  last_seen: number;
  user_agent: string;
  current: boolean;
}
export interface AuditEvent {
  at: number;
  action: string;
  detail: string;
}
