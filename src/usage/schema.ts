/**
 * The usage schema.
 *
 * Metadata lives here; payloads do not. A transcript is 200 KB of repetitive
 * JSON and there can be one per run — putting that in a column bloats the file,
 * slows every query that does not need it, and makes VACUUM painful. Artifacts
 * are written to disk gzipped and referenced by path, which costs ~60 bytes.
 *
 * The practical consequence: ~20 KB of metadata per run, so a thousand runs a
 * month is ~20 MB a year. SQLite does not notice that.
 */

/** Applied on every open. Connection state, not schema. */
export const PRAGMAS = `
PRAGMA busy_timeout = 1000;
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;
`;

/**
 * A run in progress counts the turns it has finished. Added up again each time,
 * because a turn may be recorded twice, and left alone once the run has ended.
 */
export const COUNT_LIVE = `
UPDATE runs SET (input_tokens, output_tokens, cache_read, cache_write, iterations) = (
  SELECT COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0), COALESCE(SUM(cache_read), 0), COALESCE(SUM(cache_write), 0), COUNT(*)
    FROM turns WHERE run_id = runs.id)
 WHERE id = ? AND status = 'running'`;

/**
 * Ordered migrations. Index + 1 is the `user_version` a database is at after
 * running it, so an existing file only runs what it has not seen.
 *
 * `CREATE TABLE IF NOT EXISTS` cannot add a column to a table that already
 * exists, so a schema change is a new entry here, never an edit to an old one.
 */
export const MIGRATIONS: string[] = [
  // 1 — initial
  `
CREATE TABLE IF NOT EXISTS runs (
  id              TEXT PRIMARY KEY,
  started_at      INTEGER NOT NULL,
  ended_at        INTEGER,
  status          TEXT NOT NULL,

  host            TEXT NOT NULL,
  owner           TEXT NOT NULL,
  repo            TEXT NOT NULL,
  surface         TEXT NOT NULL,

  flow            TEXT NOT NULL,
  trigger         TEXT NOT NULL,
  skill           TEXT,
  routine         TEXT,
  issue_number    INTEGER,
  pr_number       INTEGER,
  actor           TEXT,

  provider        TEXT NOT NULL,
  model           TEXT NOT NULL,
  fell_back_to    TEXT,

  iterations      INTEGER NOT NULL DEFAULT 0,
  stopped_by      TEXT,
  error           TEXT,
  result_url      TEXT,

  input_tokens    INTEGER NOT NULL DEFAULT 0,
  output_tokens   INTEGER NOT NULL DEFAULT 0,
  cache_read      INTEGER NOT NULL DEFAULT 0,
  cache_write     INTEGER NOT NULL DEFAULT 0,
  usd             REAL    NOT NULL DEFAULT 0,
  usd_uncached    REAL    NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS runs_time   ON runs (started_at DESC);
CREATE INDEX IF NOT EXISTS runs_repo   ON runs (owner, repo, started_at DESC);
CREATE INDEX IF NOT EXISTS runs_flow   ON runs (flow, started_at DESC);

CREATE TABLE IF NOT EXISTS turns (
  id              TEXT PRIMARY KEY,
  run_id          TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  phase           TEXT NOT NULL DEFAULT 'main',
  idx             INTEGER NOT NULL,
  started_at      INTEGER NOT NULL,
  latency_ms      INTEGER,
  input_tokens    INTEGER NOT NULL DEFAULT 0,
  output_tokens   INTEGER NOT NULL DEFAULT 0,
  cache_read      INTEGER NOT NULL DEFAULT 0,
  cache_write     INTEGER NOT NULL DEFAULT 0,
  stop_reason     TEXT,
  reasoning_chars INTEGER,
  retries         INTEGER NOT NULL DEFAULT 0,
  -- A run has several agent segments (the fix, then the self-review, then any
  -- sub-agents). Each numbers its turns from 1, so the phase is part of what
  -- makes a turn unique — without it the self-review overwrites the fix.
  UNIQUE (run_id, phase, idx)
);
CREATE INDEX IF NOT EXISTS turns_run ON turns (run_id, idx);

CREATE TABLE IF NOT EXISTS tool_calls (
  id              TEXT PRIMARY KEY,
  run_id          TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  phase           TEXT NOT NULL DEFAULT 'main',
  turn_idx        INTEGER NOT NULL,
  name            TEXT NOT NULL,
  args_preview    TEXT,
  duration_ms     INTEGER,
  ok              INTEGER NOT NULL,
  error           TEXT,
  output_bytes    INTEGER
);
CREATE INDEX IF NOT EXISTS tool_run  ON tool_calls (run_id);
CREATE INDEX IF NOT EXISTS tool_name ON tool_calls (name, ok);

CREATE TABLE IF NOT EXISTS artifacts (
  id              TEXT PRIMARY KEY,
  run_id          TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL,
  path            TEXT NOT NULL,
  bytes           INTEGER NOT NULL,
  created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS artifacts_run  ON artifacts (run_id);
CREATE INDEX IF NOT EXISTS artifacts_time ON artifacts (created_at);

CREATE TABLE IF NOT EXISTS findings (
  id              TEXT PRIMARY KEY,
  run_id          TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  file            TEXT NOT NULL,
  line            INTEGER,
  lens            TEXT NOT NULL,
  severity        TEXT NOT NULL,
  category        TEXT,
  title           TEXT NOT NULL,
  pre_existing    INTEGER NOT NULL DEFAULT 0,
  posted_inline   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS findings_run ON findings (run_id);
CREATE INDEX IF NOT EXISTS findings_sev ON findings (severity, lens);
`,

  // 2 — what a run produced
  `
CREATE TABLE IF NOT EXISTS outputs (
  id              TEXT PRIMARY KEY,
  run_id          TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  -- commit | pull_request | issue | comment | branch | file | release
  kind            TEXT NOT NULL,
  -- The sha, number, path — whatever identifies it on the other side.
  ref             TEXT,
  url             TEXT,
  title           TEXT,
  created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS outputs_run  ON outputs (run_id);
CREATE INDEX IF NOT EXISTS outputs_kind ON outputs (kind, created_at DESC);
`,

  // 2 — accounts for the dashboard
  //
  // A shared token cannot be revoked for one person and says nothing about who
  // looked. The dashboard carries repository names, actor logins and error
  // strings, so it needs named accounts once more than one person can reach it.
  //
  // No password is stored, only an scrypt hash with its salt; no session token
  // is stored, only its SHA-256 — a copy of this file cannot be replayed as a
  // login.
  `
CREATE TABLE IF NOT EXISTS dashboard_users (
  username        TEXT PRIMARY KEY,
  password_hash   TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  last_login      INTEGER
);
CREATE TABLE IF NOT EXISTS dashboard_sessions (
  token_hash      TEXT PRIMARY KEY,
  username        TEXT NOT NULL REFERENCES dashboard_users(username) ON DELETE CASCADE,
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry ON dashboard_sessions (expires_at);
`,

  // What a finding said, so the dashboard can show the explanation and the
  // fix without opening the run's transcript. Secrets are redacted on write.
  `
ALTER TABLE findings ADD COLUMN body TEXT;
ALTER TABLE findings ADD COLUMN suggestion TEXT;
ALTER TABLE findings ADD COLUMN start_line INTEGER;
`,

  // Sessions that can be listed and ended one by one, and a trail of who came
  // in. Recreated rather than altered: tokens issued before this were readable
  // by any script on the page, so they should stop working.
  `
DROP TABLE dashboard_sessions;
CREATE TABLE dashboard_sessions (
  token_hash      TEXT PRIMARY KEY,
  id              TEXT NOT NULL UNIQUE,
  username        TEXT NOT NULL REFERENCES dashboard_users(username) ON DELETE CASCADE,
  created_at      INTEGER NOT NULL,
  last_seen       INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  user_agent      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX sessions_expiry ON dashboard_sessions (expires_at);
CREATE INDEX sessions_user   ON dashboard_sessions (username);
CREATE TABLE dashboard_audit (
  at              INTEGER NOT NULL,
  actor           TEXT NOT NULL,
  action          TEXT NOT NULL,
  detail          TEXT NOT NULL DEFAULT ''
);
CREATE INDEX audit_time  ON dashboard_audit (at DESC);
CREATE INDEX audit_actor ON dashboard_audit (actor, at DESC);
`,
];

/** The schema version this build expects. */
export const SCHEMA_VERSION = MIGRATIONS.length;

/**
 * Retention, in days. Zero means keep forever.
 *
 * Shipped with the feature rather than added later — retention bolted on
 * afterwards means a first cleanup that deletes months at once.
 */
export const RETENTION_DAYS = {
  /** Only useful while debugging a specific run. */
  transcript: 14,
  /** The agent's own closing summary; small, and the run list shows it. */
  final_text: 90,
  diff: 90,
  findings_artifact: 90,
  /** The bulk of the rows. */
  tool_calls: 90,
  /** Runs, turns, and findings are tiny and are the trend data. */
  runs: 0,
};
