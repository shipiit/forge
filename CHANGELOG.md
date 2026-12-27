# Changelog

## Unreleased

- **A pull request that fixes a Dependabot alert is no longer told about it.** GitHub keeps an alert open until the fix is
  merged, so a review repeated each one on the very pull request that fixed it. It now looks at the versions in that pull
  request's lockfile, and keeps an alert whenever it cannot be certain.
- **A run in progress shows the tokens and turns it has used so far.** Both said 0 until the end. Its cost still comes at the
  end, and until then the run's page and the list of runs show a dash and not $0.00.
- **Work a fix hands on is counted in its cost.** What its sub-agents used was missing from the run's total, from the cost
  under the comment, and so from the spend caps.
- **A `deep` review keeps the turns of all its reviewers.** They overwrote each other, so its timeline showed one of the three.
- **"Ran 5 commands" counts every time a command ran.** One that ran four times was counted once.

## 2.6.0

- **The dashboard tells how a run worked.** A run opens on what was asked, what the model was given, the files it opened, what
  it searched, ran and changed, and what came out. The pull request or issue is one click away, from the list too.
- **Token counts include text put in the cache.** The dashboard left it out, so a first run looked almost free of tokens. Costs
  were right.
- **A run links to the review it posted.**
- **The steward can start by itself.** `steward_auto` puts new pull requests by people with write access in its care, and
  those of the bots you list once a check fails. Off until you set it. It never takes back one that was stopped.
- **Approval rules for some folders.** `approvals.rules` asks for a number of people, or a lower line limit, where it covers
  a changed file.
- **Questions of your own before an approval.** `approvals.questions` are answered by the model about a change nothing else
  speaks against. Anything but a clear no asks for a person.
- **The steward answers other review bots.** `steward_reviewers` names them. Their findings are checked against the code, and
  answered in the thread.
- **A spend cap per pull request.** `spend_cap_per_pull_usd`, or `FORGE_SPEND_CAP_PULL` for a server. A run gets no more than
  what is left of it. Needs `FORGE_USAGE=1`.
- **`app.yml` asks for all that Forge uses**: *Checks: write*, and the events `push`, `release` and `repository_dispatch`.
  An App created earlier has to be changed by hand in its settings, and each organization then accepts it.
- **The approval check follows people.** It stayed red after a person approved, so making it a required check blocked every
  pull request that needed one. It now goes green when enough people approve the current commit, and red when somebody
  asks for changes. A workflow needs `pull_request_review: { types: [submitted, dismissed] }` for this.
- **Progress in the comment.** Reviews, fixes, CI fixes and answers show which step they are on, and how much is done, in the
  comment that becomes the result. A run that fails says so there instead of claiming to be working for ever.
  `live_progress: false` turns it off; a mention is then answered in one new comment, as before.
- **Website:** three ways to start near the top, a guide grouped by task, and a section for people who come from
  Claude Code. The tour shows how a run worked, and the answer about cost no longer promises cents for every review.
- **Security updates of packages**, among them `vite`, `cross-spawn`, `ws` and `react-router`. The Sentry client behind
  `SENTRY_DSN` goes from version 8 to 10.

## 2.5.0

### Setup and models
- **`forge setup` asks for everything in order**: the model, where Forge runs, the credentials. It then checks that the
  model answers, or writes the workflow for GitHub Actions. Credentials are not shown while typing, and an existing
  `.env` keeps its other lines.
- **`forge start`** runs the App and the dashboard, and creates the App with its settings filled in from any folder.
  `--org` creates it for an organization.
- **Your own Claude subscription** (`claude-code`): runs through the Claude Code program with a `claude setup-token`
  token, on the command line, on a server and in the Action. For your own repositories.
- **`forge models`** lists what each provider offers today, with sizes and prices.
- **The default Claude model is Opus 5.6**, which needs 30-day data retention; set `ANTHROPIC_MODEL=claude-opus-5-5`
  without it. `FORGE_EFFORT` sets how hard Claude works.
- **A request a Claude 5 model declines is answered by another Claude model**, at that model's price.
  `FORGE_REFUSAL_FALLBACK=0` turns this off. A refusal is never taken for an answer.
- A long conversation that was shortened could be refused by the newest Claude models. Fixed.

### Security
- **The agent's commands run isolated**, with an environment that names no credential: bubblewrap on Linux, Seatbelt
  on macOS, otherwise an unprivileged user (this is what the Action's container allows; it cannot block the network).
  `FORGE_SANDBOX=required` refuses to run commands without real isolation. `forge doctor` says which one you have.
- **A command cannot swap `.git` for one of its own** and have Forge run a program from it, nor read the environment of
  Forge's process.
- **What others write in a review thread is not a request** to the steward: only the reviewer's own comments are.
- **GitHub tokens are never stored in a checkout**, and what Forge posts has its own credentials removed.
- **A command can no longer read the token `actions/checkout` leaves in the job's workspace.**
- `.pem`, `.key` and nested `.env` files stay out of Docker images.

### Review
- **A rebase or force-push no longer starts from zero**: only files whose change says something else are read again.
- **`/review stop`** ends automatic reviews on one pull request. **Re-run** in the Checks tab repeats a review or scan.
- **Pull requests of more than 300 files are reviewed.** GitHub refuses to give their diff, and the review used to stop there.
- `@file` lines in the root `REVIEW.md` bring in that file.
- **A review that did not finish says so** and never passes the check. A cut-off answer used to read as "no findings".
- A folder can have its own `REVIEW.md`. Replies to findings from owners, members and collaborators inform later reviews.

### Looking after a pull request
- **`/steward` keeps a pull request ready to merge**: it fixes failing CI, answers reviews with commits and replies in
  their threads, and resolves conflicts with the base branch. `/steward stop` ends it, also in the middle of a run. It
  never merges, approves or force-pushes, and hands over after `steward_max_pushes` commits (10).
- **Another system can start a routine** with GitHub's `repository_dispatch` API.

### Findings with proof
- **Every finding quotes its code, and Forge checks the quote** against the file. One that is not there is marked.
- **Another provider's model can verify** what the first one found: `verify_provider`, `verify_model`. Each model is
  priced at its own rate in the cost line and on the dashboard.
- **`prove_findings` reproduces serious findings**: a test that fails with the change and passes without it, run by
  Forge in clean checkouts. Off by default.

### Approvals, signed commits and tools
- **An approval policy** (`approvals`): a check that says whether a pull request needs a person, and why. With
  `mode: approve` Forge approves the commit it read, and withdraws that on any push. Off unless a repository adds it.
- **Commits signed by GitHub** (`signed_commits`), for repositories that require signatures.
- **Tools from MCP servers** for fixes, answers and routines. The operator defines servers and lists their tools; a
  repository picks by name. Speaks the 2026-07-28 protocol and the session-based ones before it. No new dependency.

### App and Action
- **Both decide what to do in the same place**, so `.github/agent.yml` means the same in each. The App now also opens
  a pull request on the `agent-fix` label, and honours drafts, filters and `review_behavior`.
- `@shipit-forge` in a review thread knows the lines and the talk, runs the tests, and answers in that thread.
- CI fixes read the failing job's log.
- **The Action has outputs** (`result`, `findings`, `blocking`, `pull-request-url`, `report`) and writes a job summary.
- New settings: `assignee_trigger`, `allowed_bots`, `base_branch`, `branch_prefix`, `include_comments_by_actor` and
  `exclude_comments_by_actor`, each also an Action input.
- **Spend caps per month**, for a repository (`spend_cap_per_month_usd`) and a server (`FORGE_SPEND_CAP_MONTH`).
- `workflow_dispatch` and `schedule` can start a routine by name, a skill or a prompt.
- What Forge's own install and final test run leave behind, such as a new lockfile or `node_modules`, is no longer
  committed with a fix.

### Dashboard
- **Delivered** lists what runs left behind: pull requests, commits, issues and reports. **Tools** shows how each tool is
  used, how often it fails and how long it takes.
- **Rewritten.** Overview, Runs, Findings, Delivered, Spend, Tools and Settings, in light and dark, down to phone width.
  Search, sorting and paging happen on the server, filters live in the address, and runs and findings export to CSV.
- Overview compares with the period before, and lists what needs attention: new critical findings, repeated failures,
  runs that never finished, tools that often fail.
- **An unauthenticated request for `//` or `/%zz` stopped the whole process**, the App's webhooks with it. Fixed.
- The session is in a cookie scripts cannot read. It ends after 12 idle hours and after 7 days in any case. Settings
  lists and ends sessions, and sign-ins, exports and opened transcripts are written to an audit trail.
- The page runs under a strict content policy, an unknown username takes as long to refuse as a wrong password, and
  database errors are no longer shown to the caller.
- **Upgrading signs everybody out once.**
- **Breaking: `?token=` in an address is refused.** Send `Authorization: Bearer`, or open the link `forge dashboard` prints.

### Fixed
- **An upgrade of the usage database that was cut off, or run by two processes at once, could leave it unable to open.** It
  now happens completely or not at all.
- The example workflows review a draft once it is marked ready, and show how to have failing CI fixed. GitHub never
  starts a workflow for a `check_suite` that Actions created, so the workflow builder now offers `workflow_run`.
- **GitHub Enterprise Server: the App could not work there.** `GHES_HOSTNAME` alone is now enough.
- The default Bedrock model is `openai.gpt-oss-120b-1:0`.

## 2.4.0

### Security
- **Only collaborators with write access can start a run from a comment, `@mention` or issue.** Everyone
  else is ignored before any model call. Community-opened issues are no longer analysed automatically, and
  triage-only users can no longer start `agent-fix` by label.
- **Fork pull requests are read by number** (`refs/pull/N/head`), never by a same-named branch of the base
  repository. Forge never pushes a follow-up or a CI fix to a fork.
- **`REVIEW.md`, `FORGE.md`, `AGENTS.md`, security guidance and skills come from the base branch**, so a pull
  request cannot rewrite the rules it is reviewed by.
- **`/secrets` on a pull request scans the pull request's code.** It used to scan the default branch and
  post a passing check on the pull request's head.

### Review
- **Every finding is verified** by a second agent that re-reads the code before it is posted.
  `review_depth` (previously accepted and ignored) now means: `light` one pass, `standard` (default) find
  then verify, `deep` three focused reviewers then verify. Standard reviews cost more than before; set
  `review_depth: light` for the old behaviour. The run's spend cap is shared across the passes.
- Dependabot alerts on a review are limited to manifests the pull request touches, and never block it.
- **A push re-reviews only what it changed.** Forge records the commit each review covered and, on the
  next push, reviews the pull request's changes in the files that moved since. When none did, the previous
  review stands and no model is called. A force-push, or anything Forge cannot establish, falls back to a
  full review; `/review` is always full. Threads in files a partial review did not read are left alone.

### Scanning
- **New dependency scanner** (`dep_scan`, on by default): changed lockfiles are checked against OSV.dev for
  known CVEs and malicious releases, plus new install scripts, off-registry sources and missing integrity
  hashes. It sends package names and versions to `api.osv.dev`.

### Audit
- **`/audit` is a specialist team**: up to eight static slices (adapted from shipiit/pentest-skills) run in
  parallel within the run's spend cap, then one verifier with known false-positive shapes. Slices with
  nothing to look at (no frontend, no model SDK) are skipped. The report adds a coverage map.
- **Third-party scanners** (`external_scanners`, on by default): semgrep, gitleaks, trivy, osv-scanner, bandit
  and checkov run when installed — and the Action image now bundles them, pinned and checksum-verified. They
  run with no GitHub token or model key in their environment. Pull-request reviews do not run them.
- **`audit_skills: owner/repo@<sha>`** replaces the built-in slices with a repository's own, pinned to a commit.

### Evals
- `forge eval --model-review --cases evals/review-cases` scores the model review against planted bugs and
  their safe look-alikes.

## 2.0.0

The agent grows past reviewing pull requests: it now runs on a schedule, documents
every change it sees, and does all of it behind nine providers with prompt caching
on by default. The GitHub Action reached parity with the hosted App, the docs
became one searchable guide, and there is a generator that writes your workflow
file for you.

**Tests: 115 → 401.**

### ⚠️ Breaking

- **`CLAUDE.md` is no longer read.** Project context comes from `FORGE.md`,
  `.github/FORGE.md`, or `AGENTS.md`. Rename the file to keep your conventions
  applied. `REVIEW.md` is unchanged.
- **Skills and security patterns moved to `.forge/`.** `.claude/skills/` and
  `.claude/security-patterns.json` are no longer read; use `.forge/skills/` and
  `.forge/security-patterns.json`.
- **The output-token budget is 16384 everywhere**, up from a per-flow 4096–8192.
  Runs produce longer output and cost more per turn. Set `FORGE_MAX_OUTPUT_TOKENS`
  to restore the old ceiling. Budgets are clamped per model, so this cannot
  exceed what a model actually accepts.
- **Pin `@v2`.** `@v1` stays on 1.x and ignores every input added here.

### Models

- **Nine providers** — added Gemini (direct API key), Groq, Together, Ollama, and
  any OpenAI-compatible endpoint, alongside Anthropic, OpenAI, Vertex, and Bedrock.
- **Prompt caching**, on by default. The system prompt, every tool schema, and the
  growing transcript are cached — Anthropic `cache_control`, Bedrock `cachePoint` —
  so repeated context bills at roughly a tenth of the input rate. OpenAI and Gemini
  automatic caching is reported too.
- **Extended thinking** via `FORGE_THINKING_BUDGET` (Anthropic, Gemini), and
  `reasoning_effort` set automatically for OpenAI's o-series and gpt-5, including
  the `max_completion_tokens` switch those models require.
- **Fallback chain** — `FORGE_FALLBACK_PROVIDERS=bedrock,openai` keeps a run alive
  when the primary fails hard. Per call, not sticky.
- **Per-model output caps**, so a shared budget can never 400 on a model with a
  lower ceiling.
- **Fixed:** `ANTHROPIC_MODEL` was written by `forge setup` and never read.

### Token discipline

- **Context compaction** elides stale tool output once a transcript grows large,
  tuned not to invalidate the cached prefix on every turn.
- **Tool allowlists** strip unused schemas, which were being resent every turn.
- **`read_file` windows** large files instead of dumping them into all later turns.
- **Cost reporting** on every comment and pull request: tokens used, how many came
  from cache, and the estimated spend.

### Review

- **Scoped to the change.** A finding about a file the pull request never touched
  is discarded before it is posted — enforced in code, not just asked for.
- **`FORGE.md` and `REVIEW.md`.** Project context is followed everywhere and its
  new violations are nits; `REVIEW.md` is injected as the highest-priority block
  and overrides the default guidance.
- **Severity model** — pre-existing findings are reported but never block, and
  low-severity comments are capped with a "plus N similar items" line.
- **Check run** with a severity table, per-line annotations, and a machine-readable
  footer CI can parse. Always `neutral`, so it can never block a merge.

### New capabilities

- **Skills** — seven built-ins (`/code-review`, `/fix-issue`, `/pr-description`,
  `/commit-summary`, `/document`, `/security-audit`, `/triage`) with enforced tool
  allowlists. Override from `.forge/skills/`, or define one inline in the workflow.
- **Routines** — a saved skill plus its triggers: cron, `/run <name>`, or any
  repository event, each narrowed by filters. A scheduled run with no thread to
  reply in opens an issue with its findings.
- **Change history** — one documented entry per merged change, written from that
  change's diff alone. `history_mode: single` appends to one document;
  `per_commit` writes a file named after each change. Always a pull request.
- **Release notes** generated from the commits in a release.
- **Trigger filters** — author, title, body, base and head branch, labels, draft,
  merged, with six operators. `matches_regex` tests the whole field, not a
  substring.
- **Per-repo trigger phrase**, and `review always` subscribing a PR to
  push-triggered review via a label.
- **GitHub Enterprise Server** — set `GHES_HOSTNAME`.

### Security

- **Deterministic per-edit scan** on every write, with no model call and no token
  cost: dynamic execution, unsafe deserialization, DOM injection, hardcoded
  credentials, weak crypto, and workflow edits. Custom rules in
  `.forge/security-patterns.json`, with a ReDoS guard on the patterns themselves.

### The GitHub Action

- **Now at parity with the App.** It reads `.github/agent.yml` (it never did
  before, so routines, filters, and history settings were silently ignored there),
  and handles every route — `/audit`, change history, release notes, and `/run`
  used to be dropped.
- **Dynamic inputs:** `prompt`, `skill`, inline `skill-prompt`, `allowed-tools`,
  `disallowed-tools`, `max-turns`, `max-output-tokens`, `max-nits`,
  `trigger-phrase`, `prompt-cache`, `thinking-budget`, `fallback-providers`.

### CLI

- `forge doctor` — what is configured and what is missing, variable names only.
- `forge skills` — list built-in and repository skills.
- `forge run --skill <name>` — the building block for scheduled routines.

### Site

- One consolidated guide with command-palette search (⌘K) and scrollspy sidebars.
- A **workflow generator** that writes `forge.yml` and `agent.yml` from a form,
  with a live editable preview, per-provider requirements, and download.
- Syntax highlighting from the project's own tokens rather than a stock theme.

---

## 1.1.0 and earlier

See the git history.
