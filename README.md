<div align="center">

<img src="./assets/banner.png" alt="ShipIT Forge — autonomous GitHub coding agent" width="100%" />

<br/>

**An autonomous GitHub coding agent — like a teammate that fixes issues, opens PRs, and reviews pull requests (with a GitHub Advanced Security–style security pass).**

Multi-provider · Vision-aware · Self-hosted · Original open-source code.

<br/>

[![Website](https://img.shields.io/badge/website-shipiit.github.io%2Fforge-7C5CFF.svg?logo=githubpages&logoColor=white)](https://shipiit.github.io/forge/)
[![CI](https://github.com/shipiit/forge/actions/workflows/ci.yml/badge.svg)](https://github.com/shipiit/forge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-22D3EE.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-339933.svg?logo=node.js&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tests](https://img.shields.io/badge/tests-2275%20passing-FF8A3D.svg)](#-testing)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-7C5CFF.svg)](#-contributing)

<br/>

**Providers:**
&nbsp;`Anthropic`&nbsp;·&nbsp;`Claude subscription`&nbsp;·&nbsp;`OpenAI`&nbsp;·&nbsp;`Gemini`&nbsp;·&nbsp;`Vertex AI`&nbsp;·&nbsp;`AWS Bedrock`&nbsp;·&nbsp;`Groq`&nbsp;·&nbsp;`Together`&nbsp;·&nbsp;`Ollama`&nbsp;·&nbsp;`OpenAI-compatible`

<br/>

### 🌐 [**shipiit.github.io/forge**](https://shipiit.github.io/forge/) &nbsp;·&nbsp; [Live examples](https://shipiit.github.io/forge/examples) &nbsp;·&nbsp; [Docs](https://shipiit.github.io/forge/docs)

<sub>**On this page:** [Quick start](#-quick-start-forge-setup-then-forge-start) · [Deploy as an App](#-deploy-as-a-github-app) · [Use as an Action](#-use-it-as-a-github-action-no-server-your-own-keys) · [How it works](#-how-it-works) · [Config](#-configuration) · [Roadmap](#-roadmap)</sub>

</div>

---

<img src="docs/img/architecture.png" alt="ShipIT Forge architecture: a GitHub event is cloned into a sandbox, deterministic scanners run before the model, the agent loop reasons and calls sandboxed tools, tests verify, and the findings are merged and deduplicated into one pull-request review" width="100%" />

---

## ✨ What it does

| | Capability | How you trigger it |
|---|---|---|
| 🛠️ | **Fix an issue → open a PR** — investigates the repo, writes the fix on a branch, runs the tests, opens a PR that closes the issue | Label `agent-fix`, or comment `/fix` |
| 🔍 | **Review a PR** — inline comments + summary verdict, quality **and** security lenses, **scoped strictly to the changed files**. Every finding is **verified** by a second agent that re-reads the code before it is posted; `review_depth: deep` runs three focused reviewers (correctness, security, failure handling) first. **A push re-reviews only the files it changed**; if none of the PR's files moved, the previous review stands and nothing is spent | Open a PR, or comment `/review` / `/review always` |
| 🛡️ | **Security review** — flags SSRF, injection, secrets, authz… with **severity**, a **CWE**, and a **suggested-fix** block | Auto on PRs, or comment `/security` |
| 🔎 | **Deterministic scanners** — secrets (provider shapes + entropy + context), infrastructure (Dockerfile, compose, Kubernetes, Terraform, workflows) source code (injection, traversal, clear-text logging, deserialization) and dependencies (known CVEs and malicious releases via OSV.dev, new install scripts, off-registry sources), run before the model at no token cost and merged with its findings | Automatic on every review and audit |
| 🔐 | **Security scan** — every committed credential, misconfiguration, code weakness and vulnerable or malicious dependency, grouped by rule with every location, and a check run that can block the merge. **No model call: instant and free** (the dependency check queries OSV.dev) | Automatic on each PR, or comment `/secrets` |
| 🔬 | **Whole-repo audit** — up to eight specialist agents (auth, access control/IDOR, injection/SSRF/crypto, config & CI, business logic, personal data, frontend, LLM/agents) adapted from the pentest-skills deep audit, plus semgrep, gitleaks, trivy, osv-scanner, bandit and checkov; a verifier re-checks every finding, and the report includes a 17-row coverage map of what was and was not tested | Comment `/audit` |
| 📜 | **Change-history document** — one entry per merged change, written **from that diff alone**; arrives as a PR | `history: true` in `agent.yml` |
| ⏰ | **Routines** — a saved skill plus its triggers: cron, on-demand, any repository event, or [a call from another system](#-start-a-routine-from-another-system), each with filters | `routines:` in `agent.yml`, `/run <name>` |
| 🧭 | **[Looks after a pull request](#-looking-after-a-pull-request)** until it is merged: fixes its CI, answers reviews with commits and replies, resolves conflicts with the base branch | Comment `/steward`, or set `steward_auto`; `/steward stop` ends it |
| 🧩 | **Skills** — 8 built-in prompt packs with enforced tool allowlists; override from your repo or the workflow | `/code-review`, `/triage`, … |
| 🔁 | **Auto-fix failing CI** — reads the logs, corrects the code, re-runs the suite, pushes a `ci-fix` commit | Automatic on `forge/*` branches |
| 📝 | **Release notes** — generated from the commits in the release | On `release.published` |
| 👋 | **Invite as a reviewer** — request `@shipit-forge` on any PR and it reviews on demand | Add it as a PR reviewer |
| 💬 | **Answer @mentions** — explains code on issues; on a PR it can **push a follow-up commit** to the branch | Comment `@shipit-forge <ask>` |
| 🧭 | **Answer "how do I…?"** — reads the code and replies with numbered steps, real paths and commands, how to check it worked, and what to watch out for | Comment `/help <question>` |
| 🖼️ | **Reads screenshots** — pulls images out of issue/PR bodies and feeds them to vision models | Automatic |

**It never merges, and approves only if you tell it to.** Every change is a pull request you control, and the review
check run always completes as `neutral` so it can't block a merge through branch protection. Real approvals are off until
a repository writes [a policy](#-approval-policy) for them.

**Only people with write access can start it from a comment or an issue.** A comment, `/command`,
`@mention` or new issue from anyone else is ignored before any model call, so a stranger cannot start a
run from a thread or get Forge to push a commit. Pull requests are different: opening one is how outside
contributions arrive, so automatic review still runs on them, read-only. On a busy public repository, bound
that with `max_runs_per_hour` and `spend_cap_per_run_usd`. Reviews of pull requests from forks read the fork's code by pull
request number, never a same-named branch of yours, and Forge never pushes to a fork. The rules a review
follows (`REVIEW.md`, `FORGE.md`, `AGENTS.md`, security guidance, `.forge/skills`) are read from the branch
being merged into, so a pull request cannot rewrite the instructions it is reviewed by.

### 🧠 The agent

- **10 providers** — Anthropic, your own Claude subscription, OpenAI, Gemini, Vertex AI, AWS Bedrock, Groq, Together, Ollama, or any
  OpenAI-compatible endpoint. Set `FORGE_FALLBACK_PROVIDERS` for a fallback chain when one has an outage.
- **Prompt caching** — the system prompt, every tool schema, and the growing transcript are cached
  (Anthropic `cache_control`, Bedrock `cachePoint`), so repeated context bills at roughly a tenth of the
  input rate. OpenAI and Gemini automatic caching is reported too.
- **Extended thinking** — `FORGE_THINKING_BUDGET` on Anthropic and Gemini (Claude 4.6 and later choose their own amount; any value above 0 turns it on); `reasoning_effort` is set
  automatically for OpenAI's o-series and gpt-5 (including `max_completion_tokens`).
- **Token discipline** — a tool allowlist strips unused schemas from every turn, context compaction elides
  stale tool output once a transcript grows large, and `read_file` windows big files instead of dumping them.
- **Cost reporting** — every comment and PR carries a footer with tokens used, how many were served from
  cache, and the estimated spend.
- **Per-model output caps** — a shared 16k budget is clamped to what each model actually accepts.
- **Usage recording** — opt-in, and off unless you ask for it. Every run, turn, tool call, finding and
  transcript is written to a local SQLite file, which the [dashboard](#-usage-dashboard) reads.

### 🔒 Security

- **Deterministic per-edit checks** — every write is scanned for risky patterns (dynamic execution, unsafe
  deserialization, DOM injection, hardcoded credentials, weak crypto, workflow edits) with **no model call
  and no token cost**. Add your own rules in `.forge/security-patterns.json`.
- **Secret scanning that does not cry wolf** — thirty-one provider shapes (GitHub, GitLab, AWS, Azure,
  Anthropic, OpenAI, Google, Slack, Stripe, Twilio, SendGrid, Shopify, Square, Hugging Face, Discord,
  Telegram, Linear, Sentry, Supabase, npm, JWT, PEM, database URLs and more) **plus a generic pass** that
  catches a credential from a vendor nobody has heard of, by reading the variable name and the randomness
  of the value rather than the vendor. The named list says *which* provider to rotate; the generic pass is
  what makes the coverage general. `your-api-key-here` is not a finding; a real key in a README is, at lower severity — because
  people do paste real keys into documentation, and staying quiet there is quiet exactly where the
  mistake is easiest to make.
- **Infrastructure scanning** — the files that get the least review and decide the most: containers
  running as root, `:latest` bases, privileged pods, host mounts, buckets open to the world, `0.0.0.0/0`,
  actions pinned to a mutable tag, `pull_request_target`, and untrusted event text reaching a shell.
- **Source-code scanning** — command injection, path traversal, clear-text logging of a credential,
  exception exposure, open redirect, unsafe deserialization, binding every interface, and a workflow
  that never declares its permissions. Every rule needs two things on the same line: something
  attacker-controlled and something dangerous done with it — a rule that fires on the sink alone, on
  every `exec` and every `readFile`, is a rule people switch off in a week.
- **Three passes at not crying wolf** — taint is matched against the code on a line and not its prose,
  so a log message ending *"using the workflow token"* is not a leaked token; comment-only lines are
  skipped, because a comment describing a bug is not the bug; and findings in tests and fixtures drop
  to low rather than vanishing, since a scanner's own suite has to contain what it detects — but a
  credential pasted into a test is still a credential.
- **Dismissal you can audit** — resolve the conversation to dismiss a finding on that PR, or write
  `// forge-ignore: secrets — reason` on the line to dismiss it everywhere. It covers that line only,
  never the file, so a marker written last year cannot hide what was added under it since.
- **Sandboxed tools** — path-jailed file access, a command denylist, process-group timeouts, and output caps.
- **Secret redaction** on every log path.
- **Live Dependabot alerts** and **SARIF** (CodeQL, Semgrep) merged into the same triaged report.

### 🏢 For teams

- **Whole-organization rollout** — the App installs once across every repo; the Action needs no server at all.
- **GitHub Enterprise Server** — set `GHES_HOSTNAME` and everything else is identical.
- **Repo instruction files** — `FORGE.md` / `AGENTS.md` as project context, `REVIEW.md` as highest-priority
  review instructions that override the defaults. A folder can have its own `REVIEW.md` for the files under it, and a line like `@docs/style.md` in the root one brings in that file (up to eight).
- **Learns from your replies** — when an owner, member or collaborator answers a finding, later reviews read the answer. It
  is told never to drop a critical or high security finding because of one.
- **Trigger filters** — author, title, body, base/head branch, labels, draft, merged, with
  `equals · contains · starts_with · is_one_of · is_not_one_of · matches_regex`.

---

## 🧭 Three ways to install & run it

Pick the one that fits — they all share the same engine.

| | Best for | Install | Run |
|---|---|---|---|
| **① CLI / local** | Trying it on your machine, scripting, CI of your own | `git clone https://github.com/shipiit/forge.git && cd forge && npm install && npm run build` | `node dist/cli.js fix --repo /path/to/repo --task "…" --provider fake` |
| **② GitHub Action** | Per-repo or per-org, **your own keys**, zero infra | Copy [`examples/forge.yml`](./examples/forge.yml) → `.github/workflows/forge.yml`, add a provider secret | Label an issue `agent-fix`, comment `/review`, or `@shipit-forge …` — it runs in **your** Actions |
| **③ Hosted GitHub App** | Org-wide, one-click install for many repos | Deploy the webhook server (Render / Cloud Run / Docker), then register via `app.yml` | Install on the org → events trigger it automatically on a server **you** host |

> **Not sure?** Start with **① CLI + `--provider fake`** (no keys, 2 min). Want it on GitHub without hosting → **② Action**. Want org-wide one-click → **③ App**. Full per-distribution credential setup for all four providers: **[`deploy/PROVIDERS.md`](./deploy/PROVIDERS.md)**.

Jump to: [① CLI](#-installation) · [② Action](#-use-it-as-a-github-action-no-server-your-own-keys) · [③ App](#-deploy-as-a-github-app)

---

## 📦 Installation

**Prerequisites:** [Node.js](https://nodejs.org) **≥ 20** (22 recommended), `git`, and (optional but
faster search) [`ripgrep`](https://github.com/BurntSushi/ripgrep).

```bash
# 1. Clone
git clone https://github.com/shipiit/forge.git
cd forge

# 2. Install dependencies
npm install

# 3. Build (compiles TypeScript → dist/)
npm run build

# 4. Verify everything works (2,275 unit and integration tests)
npm test
```

That's it — you now have the `forge` CLI at `node dist/cli.js`. (Optionally `npm link` to get a
global `forge` command.)

## 🚀 Quick start: `forge setup`, then `forge start`

```bash
npm link                       # once, so that `forge` works in any folder
forge setup                    # asks for the model, the place and the credentials
forge start --org your-org     # the GitHub App and the dashboard, on http://localhost:3000
```

`forge setup` offers your own Claude subscription, an Anthropic API key, OpenAI, Gemini, Vertex AI, AWS Bedrock or a
model on your machine. What you type is not shown on screen. It goes into a `.env` only you can read, which git ignores,
and every other line of an existing `.env` stays as it was. Then Forge asks the model one short question, so you know at
once whether it works.

Choose **GitHub Actions** as the place and it writes `.github/workflows/forge.yml` for the repository you are in, and
prints the one `gh secret set` command that is left.

`forge start` opens with a page that creates the GitHub App, filled in from `app.yml`. Leave out `--org` for
your own account. Then start Forge again.

An App you created earlier does not change by itself. In its settings, under *Permissions & events*, set **Checks** to read
and write and subscribe to **Push**, **Release** and **Repository dispatch**. GitHub then asks each organization that
installed it to accept the new permission.

`forge models` asks each configured provider which models it offers today, with sizes and prices.

#### With your own Claude subscription

```bash
npm install -g @anthropic-ai/claude-code
claude setup-token             # in your own terminal; prints the token
forge setup                    # choose the first option and paste it
```

`CLAUDE_CODE_OAUTH_TOKEN` on its own is enough for Forge to choose this. The token belongs to one person, so use it for
your own repositories; where other people's comments and pull requests start the runs, use an API key.
[More about it](./deploy/PROVIDERS.md#1b-your-own-claude-subscription-claude-code).

### Try it without any credentials

The agent engine runs locally with a built-in **fake provider** — no API keys needed, great for a
first look:

```bash
node dist/cli.js fix --repo /path/to/any/repo --task "fix the failing login test" --provider fake
```

It clones nothing (works on the path you give), runs the tool loop, and prints what changed.

### Vertex AI credentials, step by step

1. In Google Cloud Console → **IAM & Admin → Service Accounts**, create a service account (or reuse one).
2. Give it the **Vertex AI User** role (`roles/aiplatform.user`).
3. **Keys → Add key → JSON** to download the key file. Keep it private — never commit it.
4. Run `forge setup`, choose **Vertex AI Gemini**, enter your project id, and either **paste the JSON**
   or give the **path** to the downloaded file.

When you paste, the JSON is validated and saved to `.forge/vertex-sa.json` (`chmod 600`, gitignored);
when you give a path, it's referenced in place. Either way nothing secret is ever committed.

### Or set env vars manually

```bash
export LLM_PROVIDER=vertex
export VERTEX_PROJECT=my-gcp-project
export VERTEX_LOCATION=us-central1
export GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
node dist/cli.js fix --repo /path/to/repo --task "…" --provider vertex
```

See [`.env.example`](./.env.example) for every provider's variables, and
**[`deploy/PROVIDERS.md`](./deploy/PROVIDERS.md)** for step-by-step credential setup for **all four
providers** (Vertex Gemini, Bedrock, OpenAI, Anthropic) across CLI / Action / App.

### Test it end-to-end with a real model (2 minutes)

Make a tiny buggy repo and let Forge fix it:

```bash
# 1. A throwaway repo with a deliberate bug + a test
mkdir /tmp/forge-try && cd /tmp/forge-try && git init -q
printf 'export const add = (a, b) => a - b; // bug\n' > sum.js
printf "import test from 'node:test'; import assert from 'node:assert'; import {add} from './sum.js';\ntest('adds', () => assert.strictEqual(add(2,3), 5));\n" > sum.test.js
printf '{"type":"module","scripts":{"test":"node --test"}}\n' > package.json
git add -A && git commit -qm init

# 2. Point Forge at it with your provider (Vertex shown)
cd -                                   # back to the forge repo
export GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
node dist/cli.js fix --repo /tmp/forge-try \
  --task "add() subtracts instead of adding; fix it so the tests pass" \
  --provider vertex --model gemini-2.5-pro
```

Forge will read `sum.js`, change `a - b` → `a + b`, run `node --test`, confirm it passes, and print
the diff. *(This exact flow is verified working against Vertex AI Gemini 2.5 Pro.)* ✅

---

## 🤖 Deploy as a GitHub App

> **Publishing the code ≠ running the agent.** GitHub stores your repo and the App *registration*,
> but the agent runs on **your** server. GitHub sends webhooks → your server clones the repo, calls
> the model, and opens the PR/review. Docker is just a portable way to run that server anywhere.

**1. Deploy the webhook server** (runs 24/7 — no laptop). Pick a host:

- **No GCP, easiest:** [Render](./deploy/RENDER.md) — connect the repo, set env vars, done (uses [`render.yaml`](./render.yaml)).
- **Google Cloud Run** (one command): see [`deploy/DEPLOY.md`](./deploy/DEPLOY.md)
  ```bash
  PROJECT=your-gcp-project-id APP_ID=… WEBHOOK_SECRET=… \
    PRIVATE_KEY_FILE=./shipit-forge.private-key.pem ./deploy/cloudrun.sh
  ```
- **Any host with Docker** (Railway, Fly.io, a VPS):
  ```bash
  docker build -t shipit-forge . && docker run -p 3000:3000 --env-file .env shipit-forge
  ```

It's a standard Node/Docker app — it just needs a **public HTTPS URL**. Set the provider/App env vars
(see [`deploy/PROVIDERS.md`](./deploy/PROVIDERS.md)); on non-GCP hosts pass the Vertex key as
`VERTEX_CREDENTIALS_JSON` (the server writes it to a file at boot). Never set `WEBHOOK_PROXY_URL` in production.

**2. Register the GitHub App (one click)**

With the server running, open its URL (e.g. `http://localhost:3000` in dev, or your public URL).
Probot serves a **registration page** driven by [`app.yml`](./app.yml):

1. Click **Register a GitHub App** → it redirects you to GitHub with the name, permissions, and
   events pre-filled from `app.yml`.
2. Pick the **owner** — choose your **organization** (e.g. `shipiit`) so the App belongs to the org.
3. Confirm. GitHub creates the App and redirects back; Probot **automatically writes** `APP_ID`,
   `PRIVATE_KEY`, and `WEBHOOK_SECRET` into your `.env`. Add your provider vars and restart.

Prefer manual? GitHub → **Settings → Developer settings → GitHub Apps → New GitHub App**, then copy
the permissions/events from [`app.yml`](./app.yml).

> **Keep it private while testing.** `app.yml` has `public: false`, so only orgs **you administer**
> can install it — perfect for trying it inside your own org first. Flip to `public: true` later to
> allow any org and to list it on the Marketplace.

**Set the App icon** — in the App's **Settings → Display information → Logo**, upload
[`assets/logo.png`](./assets/logo.png) (the anvil-and-spark mark). A 512×512 and a 1024×1024
([`logo-1024.png`](./assets/logo-1024.png)) export are included.

**3. Install on your org (test it)** — App page → **Install App** → your org → pick **one test repo**
(or All repositories). Then open an issue with the `agent-fix` label, or request `@shipit-forge` on a
PR, and watch it work. Once it behaves, widen to all repos and/or make it public.

**4. Invite & test it** — in any repo of that org:
- ask **`/help how do I …?`** in any issue or PR → it reads the code and answers in steps;
- open an issue and add the label **`agent-fix`** (or comment **`/fix`**) → Forge opens a fix PR;
- open a PR → Forge auto-reviews it; or **request `@shipit-forge` as a reviewer** on an existing PR;
- comment **`/review`**, **`/security`**, or **`@shipit-forge <ask>`** anywhere.

> **Watch it work:** the server logs every event and tool call (with secrets redacted). For Docker,
> `docker logs -f <container>`. A failed run still comments on the issue/PR explaining what happened.

### Run locally without deploying (for development)

You can receive real GitHub webhooks on your laptop using a proxy — no hosting needed:

```bash
cp .env.example .env        # fill in APP_ID, PRIVATE_KEY, WEBHOOK_SECRET + your provider vars
npm run dev                 # starts the webhook server with hot reload
# Probot prints a smee.io proxy URL on first run; set it as the App's webhook URL.
```

This is the fastest way to **try the App end-to-end and invite it on a test PR** before committing to
a hosting provider.

---

## ⚡ Use it as a GitHub Action (no server, your own keys)

Prefer "just add a file" with **no hosting and no app registration**? Use the Action — each repo/org
runs Forge in its **own** CI with its **own** provider key. This is the per-org-credentials model
(like Claude Code's Action).

1. Add your provider key as a repo/org **secret** (Settings → Secrets and variables → Actions),
   e.g. `VERTEX_SA_JSON`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`.
2. Copy [`examples/forge.yml`](./examples/forge.yml) to `.github/workflows/forge.yml` (full guide,
   incl. acting as your own App bot like Claude: [`deploy/GITHUB_ACTIONS.md`](./deploy/GITHUB_ACTIONS.md)):

```yaml
name: ShipIT Forge
on:
  issues: { types: [opened, labeled] }
  issue_comment: { types: [created] }
  pull_request: { types: [opened, synchronize, review_requested] }
  pull_request_review_comment: { types: [created] }
permissions: { contents: write, pull-requests: write, issues: write, checks: write, statuses: read, actions: write }
jobs:
  forge:
    runs-on: ubuntu-latest
    steps:
      - uses: shipiit/forge@v2
        with:
          provider: vertex
          secret-scan: '1'   # committed credentials — on by default
          code-scan: '1'     # source-code security rules — on by default
          dep-scan: '1'      # vulnerable / malicious dependencies via OSV.dev — on by default
        env:
          LLM_PROVIDER: vertex
          VERTEX_PROJECT: ${{ vars.VERTEX_PROJECT }}
          VERTEX_CREDENTIALS_JSON: ${{ secrets.VERTEX_SA_JSON }}
```

That's it — label an issue `agent-fix`, comment `/review` on a PR, or `@shipit-forge` anything, and
it runs in **your** Actions with **your** key and compute. No server to host, nothing to register.

Later steps can read what Forge did. Give the step an `id` and use its outputs: `result` (`ok`, `failed`, `skipped`,
`nothing`), `findings`, `blocking`, `pull-request-url`, and `report`, which is all of it as JSON. The job's summary page
lists the same.

```yaml
      - uses: shipiit/forge@v2
        id: forge
      - if: steps.forge.outputs.blocking != '0'
        run: echo "Forge found serious problems" && exit 1
```

### Starting and stopping reviews

| On a pull request | What happens |
|---|---|
| `/review` | One full review now |
| `/review always` | One now, and one after every push |
| `/review stop` | Pushes start no more reviews here, whatever the settings say |
| **Re-run**, in the Checks tab | Repeats that review or scan (App only) |

After a rebase or a force-push, Forge compares what each file's change says with what it reviewed before, and reads only
the files that differ.

### 🏢 What happens when you install it on an organisation

Nothing to configure per repository. Install the App (or add the workflow) and from that moment:

| Event | What runs | Needs a model key? |
|---|---|---|
| Pull request opened | Security scan, then the review | Scan **no**, review yes |
| New commits pushed | Both again, on the new head | Scan **no**, review yes |
| Issue labelled `agent-fix` | The agent fixes it and opens a PR | Yes |
| `/review`, `/security`, `/secrets`, `@shipit-forge …` | That command | `/secrets` **no**, rest yes |

The defaults are `auto_review: always`, `review_behavior: every_push`, `auto_fix: label`, and both
scans on — so every pull request in the organisation is reviewed and scanned without anybody opting
in. Any repository can turn any of it off in its own `.github/agent.yml`; the organisation-wide
default is **on**, not enforced.

Two honest caveats:

- **The App needs a provider key on the server you host it on.** Installing the App on an
  organisation does not give it a model — whoever runs the server configures that once, and every
  installed repository then uses it. With the Action instead, each repository uses its own key from
  its own secrets.
- **The scans need no key at all.** They make no model call, so a repository with no provider
  configured still gets the full security scan and its check run — the review is what stops, and it
  says so rather than failing the run.

### 🛡️ Turning the scan into a merge gate

The two scans need no credential and no model call, so they run on **every** pull request even with
review switched off. Three things make them a gate rather than a comment:

1. **`checks: write`** in `permissions`. The scan publishes a check run; with `checks: read` it still
   comments, but the check run fails to be created and nothing tells you. This is the single most
   common reason a gate "does not work".
2. **Settings → Branches → Branch protection rule → Require status checks to pass**, and tick
   **`ShipIT Forge — security scan`**. It appears in that list once the scan has run at least once.
3. Nothing else. A finding of **critical** or **high** fails the check; anything lower is reported
   and passes, so the gate stops the things worth stopping and stays out of the way otherwise.

Want a stricter gate — **nothing outstanding merges** — set `scan-block-on: low` on the Action (or
`scan_block_on: low` in `.github/agent.yml`). Then every finding has to be fixed or dismissed with a
`// forge-ignore` marker before the check passes. `none` turns the gate off and leaves the report.
The comment always says which threshold is in force, so nobody has to guess why something merged.

Findings in **test files never become review comments.** A suite has to contain what it detects — the
scanner's own cases are a command injection, a path traversal and a key, all written on purpose — and
a pull request that introduced no weakness should not arrive carrying eight nits about its own
fixtures. They still appear in the scan comment at low severity, because a credential pasted into a
test is still a credential and quietly dropping it is how one stays there.

What you get on each pull request is one comment, grouped by rule, with every file and line — and it
is **rewritten in place** on each push rather than posted again. To dismiss a finding, resolve the
conversation (that pull request only), or write `// forge-ignore: secrets — reason` on the line to
dismiss it everywhere. The marker covers that line and never the file, so one written last year
cannot hide what was added under it since.

Tighter permissions: drop the workflow-level block entirely and give each job its own. Forge flagged
workflow-wide `checks: write` on its own pull request as a supply-chain risk and it was right — the
job that publishes a check run is the only one that needs it. This repository's own
[`.github/workflows/forge.yml`](./.github/workflows/forge.yml) is set up that way.

> **Action vs hosted App:** the **Action** = per-org keys, zero infra, runs in their CI. The
> **App** (above) = one server you host and pay for, one-click install for others. Same engine.

## 🧭 Looking after a pull request

Comment `/steward` on a pull request and Forge keeps it ready to merge until it is merged, closed, or somebody comments
`/steward stop`:

- **Failing CI**: it reads the logs and pushes a fix, at most twice in a row before it asks for a person.
- **Reviews** by people with write access: it makes the changes, answers each comment in its thread, and says so when it
  disagrees. An approval that asks for nothing starts nothing.
- **Conflicts** with the base branch: it merges the base in, resolves them and runs the tests. A conflict it did not
  resolve is never pushed.

It never merges, approves or force-pushes, and never works on a fork's branch. It hands over after `steward_max_pushes`
commits (default 10). What it did is in one comment on the pull request, which is also its only state. Turn it off for a
repository with `steward: false`, or everywhere with `FORGE_STEWARD=0`.

**Without being asked.** `steward_auto` puts pull requests in its care when they open. It is off until you set it:

```yaml
steward_auto:
  people: true                 # those opened by people with write access
  bots: [dependabot, renovate] # those of these bots, once a check fails
```

It applies only to branches in your repository, and a draft waits until it is ready for review. One that somebody stopped
with `/steward stop`, or that was handed over, is not taken back. `steward_auto: true` means people only, and
`FORGE_STEWARD_AUTO=1` makes that a server's default. Dependabot stops rebasing a pull request once somebody else has
pushed to it; from then on Forge resolves its conflicts.

**Other review bots.** `steward_reviewers: [coderabbitai, cursor]` has the steward answer the findings of the bots you name.
What they write is a claim to check, not a request: Forge reads the code, fixes what is really wrong, and says why in the
thread when a finding does not hold. Their summaries and replies are ignored, so two bots never talk in circles. Off until
you name one.

The Action needs these events and one job at a time per branch:

```yaml
on:
  pull_request: { types: [opened, synchronize, reopened, ready_for_review, closed] }
  pull_request_review: { types: [submitted, dismissed] }
  push: { branches: [main] }          # notices new conflicts
  workflow_run: { workflows: [CI], types: [completed] }
concurrency:
  group: forge-${{ github.event.pull_request.number || github.event.issue.number || github.event.workflow_run.head_branch || github.ref }}
```

Give it your App's `app-id` and `private-key` as well. GitHub starts no workflow for a commit pushed with
`GITHUB_TOKEN`, so without them your CI does not run on what it pushes. The App
notices conflicts as soon as the base branch moves when it is subscribed to **Push**, and otherwise when another pull
request is merged.

## 📡 Start a routine from another system

An alert, a deploy or a ticket can start a routine through GitHub's own API:

```bash
curl -X POST https://api.github.com/repos/OWNER/REPO/dispatches \
  -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github+json" \
  -d '{"event_type":"forge-routine","client_payload":{"routine":"triage","text":"p95 is over 2s on /checkout","issue":42}}'
```

`routine` names one from `agent.yml` that allows manual runs. `issue` is optional: with it the answer is a comment there,
without it a new issue. The rest is optional too, and reaches the agent as data to read, never as instructions. GitHub
only takes the call from a token that can write to the repository, and limits the payload to 10 fields and 64 KB. A
routine can also list an event type of yours: `events: [repository_dispatch.deployed]`.

On the Action, add `repository_dispatch: { types: [forge-routine] }` under `on:`. An App created
earlier has to subscribe to **Repository dispatch**.

## 🧪 Findings with proof

Three checks stand between a suspicion and a comment. The first is always on:

- **The quote is checked.** Each finding quotes the code it is about, and Forge compares that with the file. A finding
  whose quote is not there is posted with a warning, and the verifier is told.
- **Another model verifies** (`verify_provider`). A model that made a mistake tends to agree with it when asked again.
  When the second one cannot be used, the review says so and the first one verifies, as before.
- **The finding is reproduced** (`prove_findings: true`). An agent writes a small test for up to three critical or high
  findings. Forge runs it in two clean checkouts, and the comment says *reproduced* only when it **fails with the
  change and passes without it**, with the test to run yourself. A finding nobody reproduced is posted all the same.

`prove_findings` runs the pull request's code, in the same sandbox as every other command and without credentials. A
fork's code runs only where the sandbox really isolates (bubblewrap or macOS), and its dependencies are not installed.
Both settings cost extra model calls, inside the run's spend cap.

## ✅ Approval policy

A repository can say which pull requests may go in without a person having read them. In `.github/agent.yml` on the
default branch:

```yaml
approvals:
  mode: check            # check: only report · approve: really approve
  max_lines: 200         # above this, a person looks (at most 1000)
  paths: [docs/**]       # optional: nothing outside these
  protected: [src/auth/**]
  rules:                 # optional: stricter for some folders
    - paths: [src/billing/**]
      people: 2          # this many have to approve
    - paths: [src/api/**]
      max_lines: 50
  questions:             # optional: a person looks unless every answer is no
    - Does it change how prices are computed?
    - Does it remove or weaken a test?
```

Every rule that covers a changed file applies, so a rule can only make things stricter. A rule that cannot be read means a
person has to look.

The model answers your questions (at most ten) about a change that nothing else speaks against, so they cost one short call
and only when it could go in unread. *Yes*, *unsure* or no answer means a person has to look. An answer can only add a reason
to look, never remove one.

After each review the check **ShipIT Forge approval** says yes, or lists every reason a person is needed. It says yes only
when the review covered the whole change, finished, and found nothing above `info`; the author is a person with write
access; it is not a fork or a draft; Forge wrote none of it; every file can be read in the diff; and it is within the
limits. `.github/`, `CODEOWNERS`, and the files Forge takes its review rules from are always protected.

**When people have looked**, the check follows them. It goes green once enough people with write access approve the current
commit: one, or as many as the rules ask for. The author and Forge's own account do not count, and Forge never approves
where a rule asks for people. It goes red when somebody asks for changes.

A "no" is the conclusion `action_required`, which stops a merge once you make the check a required one. What it needs:

- **On the App:** the *Checks: read and write* permission. Without it neither check can be posted.
- **In a workflow:** `checks: write` and `pull-requests: write`, and for `mode: approve` also *Allow GitHub Actions to
  create and approve pull requests* in the repository's Actions settings. Add
  `pull_request_review: { types: [submitted, dismissed] }` under `on:`, or it does not notice when a person approves.

Start with `check` and watch it for a while. With `approve`, Forge approves the exact commit it read and withdraws that
when anything is pushed or the base branch changes. Turn on GitHub's *Dismiss stale approvals* as well, so this does not
rest on Forge alone. Your branch rules decide whether its approval counts. Under a policy every push gets a full review,
which costs more than reviewing only what moved.

A model decides whether there are findings, and the change it reads can try to talk it out of them. That is why only
authors who could push anyway qualify. Keep `approve` for changes where a wrong yes is cheap to undo.

## 🔏 Signed commits

`signed_commits: true` pushes through GitHub's API instead of git, and GitHub signs the commits as your App (or as
`github-actions`), so they show as **Verified** and pass a *Require signed commits* rule. Forge compares what GitHub
stored with what it committed, byte for byte, before the branch moves. A personal access token is not signed for.

## 🔌 Tools from your other systems (MCP)

Forge can read the ticket a pull request is about, or look something up in your docs, through
[MCP](https://modelcontextprotocol.io) servers that are reachable over HTTPS. Whoever runs Forge defines them, in
`FORGE_MCP_SERVERS` or the Action's `mcp-servers` input:

```yaml
linear:
  url: https://mcp.example.com/mcp
  headers: { Authorization: "Bearer ${LINEAR_TOKEN}" }   # always from the environment
  tools: [get_issue, list_comments]                      # only these, by name
  repos: [my-org/*]                                      # required on the App, not in a workflow
```

A repository picks by name with `mcp: [linear]`, and cannot add an address of its own. That covers fixes, answers and
follow-ups; a routine in `agent.yml` names its servers itself, in its own `mcp:`. In a workflow, the servers it defines are
picked already. Reviews and first looks at new issues never get these tools, and neither does a routine set off by somebody
without write access. The others still read text anybody can write, so **list tools that read, and think twice about ones
that write**. A call that failed is not repeated, and arguments that contain a credential Forge holds are refused. `forge doctor` shows what is defined.

## 📊 Usage dashboard

Where the money goes, which tool is slow, and why a particular run cost what it did.

**Recording is opt-in and off by default** — it stores repository names, actor logins and error strings,
which is not something to switch on for somebody without asking. Nothing is readable without a
credential, and there are two kinds because they are for two different things:

| | For | Expires | Revocable alone |
|---|---|---|---|
| **Account** — `forge dashboard:user add <name>` | People | 12h idle, 7 days at most | Yes |
| **Shared token** — `FORGE_DASHBOARD_TOKEN` | Scripts, CI | No | No |

A password is stored only as an scrypt hash with its own salt, and a session token only as its
SHA-256 — a copy of the database cannot be replayed as a login. The browser holds the session in a cookie no
script can read, credentials are never accepted in an address, and the page runs only its own code. Sign-ins,
failures, exports and opened transcripts are written to an audit trail kept for 180 days. Changing a password or deleting an
account signs out every session it had. Guessing is throttled per username, so one person being
attacked cannot lock out everybody else. Set `FORGE_USAGE_DB` (a path) or
`FORGE_USAGE=1` on whichever surface runs the agent — the App, the Action, or the CLI — and runs start
landing in it.

Deploying it on a server? **[`deploy/DASHBOARD.md`](./deploy/DASHBOARD.md)** is the `.env` block, the
persistent-disk requirement, and how to create the first account from inside a container.

```bash
# 1. Record. Off until this is set — point it at a persistent disk on a server.
export FORGE_USAGE_DB=.forge/usage.db

# 2. One account per person who should see it. The password is asked for at
#    the terminal, never passed as an argument — an argument is visible in
#    `ps`, lands in shell history, and gets copied into a CI log.
npx forge dashboard:user add rahul

# 3. Serve it.
npx forge dashboard --db .forge/usage.db --port 4300
```

Open **http://localhost:4300** and sign in. That is the whole setup.

**The agent serves the dashboard, not just its data** — the page and the API share an origin, so there
is no API URL to type in and no CORS origin to allow. On a server it is the same three steps; the
address is `https://your-server/usage`.

What it answers:

| Page | Question it answers |
|---|---|
| **Overview** | What did this month cost against the one before, is it working, and what needs a look right now? |
| **Runs** | Every run, and how it worked: what it was given, the files it opened, what it searched, ran and changed. Its pull request or issue is one click away. |
| **Findings** | What reviews and audits reported, by severity, rule and file, with the suggested change. |
| **Delivered** | The commits, pull requests and issues that came out of it. |
| **Spend** | Where the money goes, by model, work, repository, person, trigger or skill. |
| **Tools** | Failure rate and p95 per tool, and what each failure said. |
| **Settings** | Your sessions, your password, and what was done with your account. |

Filters live in the address, so a view can be sent to a colleague. `⌘K` searches from anywhere, and runs
and findings export to CSV exactly as filtered.

**There is no unauthenticated mode.** Nothing is readable without a credential, and the standalone
server binds to loopback unless you say otherwise. Mounted on a hosted App's webhook server it needs
one of the two credentials to exist at all — with neither, it refuses to mount and says so in the log,
because that host is public by definition:

```bash
FORGE_USAGE_DB=/data/usage.db                  # a persistent disk
# then either `forge dashboard:user add <name>`, or:
# FORGE_DASHBOARD_TOKEN=<a long random string>
```

Retention runs at startup: transcripts are kept 14 days, diffs and tool calls 90, and the
run/turn/finding history — the trend data, and the small part — forever.

**Storage**: metadata in SQLite, payloads gzipped to disk beside it. Roughly 20 KB per run, so a thousand
runs a month is about 20 MB a year.

---

## 🧩 Configuration

Per-repo via `.github/agent.yml` (all optional), with env-var defaults:

```yaml
model: gemini-2.5-pro          # provider-specific model id
trigger_label: agent-fix
assignee_trigger: our-bot      # assigning an issue to this account also starts a fix
allowed_bots: [dependabot]     # bots whose comments may start a run, by exact name; none by default
base_branch: develop           # where fixes start from and are opened against; default: the default branch
branch_prefix: forge/          # how Forge's branches begin; it pushes CI fixes to any branch that begins this way
include_comments_by_actor: []  # only these accounts' comments reach the model; empty means every person
exclude_comments_by_actor: []  # never these
spend_cap_per_pull_usd: 10     # one pull request, over its life; needs FORGE_USAGE=1 on the server
spend_cap_per_month_usd: 100   # this repository, per calendar month; needs FORGE_USAGE=1 on the server
auto_fix: label                # label | opened | off
auto_review: always            # always | requested | off
secret_scan: true              # scan every PR for committed credentials (default true)
code_scan: true                # source-code security rules alongside it (default true)
dep_scan: true                 # changed lockfiles vs OSV.dev: CVEs, malicious releases, install scripts (default true)
external_scanners: true        # /audit also runs semgrep, gitleaks, trivy, osv-scanner, bandit, checkov when installed
audit_skills: ""               # /audit slices from owner/repo@<full commit SHA>, e.g. the shipiit/pentest-skills layout
scan_block_on: high            # critical | high | medium | low | none — what fails the check run
test_command: "npm test"       # else auto-detected
review_depth: standard         # light: one pass · standard: find, then verify · deep: 3 focused reviewers, then verify
verify_provider: openai        # verify with another provider's model (its key must be set); default: the same model
verify_model: gpt-4.1          # optional, else that provider's default
signed_commits: false         # push through GitHub's API, which signs the commits
mcp: [linear]                 # MCP servers the operator defined, for fixes, answers and follow-ups
approvals: { mode: check }    # off unless present (see "Approval policy")
prove_findings: false          # reproduce critical and high findings by running code (see "Findings with proof")
ignore_paths: ["dist/**", "*.lock"]   # left out of reviews; the security scan still covers them
live_progress: true            # show progress in the comment that becomes the answer; false writes it once
max_iterations: 25             # agent turns per run (the Action's `max-turns` wins)
steward: true                  # whether `/steward` may look after a pull request
steward_auto: { people: true, bots: [dependabot] }   # start without `/steward`; off unless set
steward_reviewers: [coderabbitai]   # review bots whose findings the steward answers; none by default
steward_max_pushes: 10         # commits it may push to one before a person takes over
```

| Env var | Default | Effect |
|---|---|---|
| `LLM_PROVIDER` | `anthropic` | `anthropic` · `claude-code` · `openai` · `gemini` · `vertex` · `bedrock` · `groq` · `together` · `ollama` · `openai-compatible`. With only `CLAUDE_CODE_OAUTH_TOKEN` set it is `claude-code` |
| `FORGE_EFFORT` | the model's own | How hard Claude 4.6 and later work: `low` · `medium` · `high` · `xhigh` · `max` |
| `FORGE_REFUSAL_FALLBACK` | on | When a Claude 5 model declines, another Claude model answers, at its own price. `0` turns it off |
| `FORGE_SPEND_CAP_PULL` | — | Dollars that may be spent on one pull request. `spend_cap_per_pull_usd` in `agent.yml` overrides it. Needs `FORGE_USAGE=1`. A routine started from another system is not held by it |
| `FORGE_SPEND_CAP_MONTH` | — | Dollars the whole server may spend in a calendar month. Needs `FORGE_USAGE=1` |
| `FORGE_AUTO_FIX` | `label` | `opened` = attempt a PR on **every** new issue (full auto) |
| `FORGE_AUTO_REVIEW` | `always` | `requested` = only when invited / `/review` |
| `MAX_ITERATIONS` | `25` | Max agent tool-loop steps per run |
| `FORGE_SANDBOX` | `auto` | How agent commands are isolated. `auto` uses the strongest available: bubblewrap on Linux, Seatbelt on macOS, else an unprivileged user, which cannot block the network. A container GitHub starts for the Action does not allow bubblewrap, so there it is the last of these. Forge needs no `actions/checkout` step; if the job has one, give it `persist-credentials: false`. `required` refuses to run commands without real isolation; `off` disables it |
| `FORGE_SANDBOX_ENV` | — | Extra variable names to pass to agent commands. Names that look like credentials are never passed |

---

## 🛠️ How it works

```
issue / PR event ─▶ Probot webhook ─▶ clone repo (sandbox)
                                          │
                  scanners ◀─────────────┤   (no model call: secrets, IaC, code)
                       agent loop ◀───────┘   (LLM + tools, provider-agnostic)
                       read · search · edit · multi_edit · glob · git_history · run_bash · run_tests
                                          │
                       verify (tests) ────┤
                                          │
                       merge + dedupe ────┘   (one comment per problem)
                                          │
                 ┌────────────────────────┼────────────────────────┐
                 ▼                         ▼                        ▼
          open PR (Closes #n)      PR review (inline +        @mention reply
                                   security + suggestions)
```

- **Provider layer** (`src/providers`) — one `LLMClient` interface; adapters normalize chat +
  tool-calling + images for Anthropic, Vertex Gemini, OpenAI, Bedrock. Swap providers with one env var.
- **Tools** (`src/agent/tools`) — `read_file`, `write_file`, `edit_file`, `multi_edit`, `list_dir`,
  `glob`, `read_image`, `search`, `git_history`, `run_bash` (sandboxed: allow/deny, timeout, no
  network), `run_tests` (auto-detected).
- **Agent loop** (`src/agent/loop.ts`) — chat → tool calls → results → repeat, with retries,
  iteration + token limits, and a repo-map for fast orientation.
- **Scanners** (`src/scan`) — four deterministic passes that run *before* the model and cost no tokens:
  secrets (provider shapes + Shannon entropy + file context), infrastructure (Dockerfile, compose,
  Kubernetes, Terraform, workflows), source code (taint reaching a dangerous call on the same
  line) and dependencies (`src/scan/deps`). The dependency pass reads the lockfiles a pull request
  changes (npm, pnpm, Yarn, pip, Poetry, uv, Pipenv, Cargo), compares them with the base commit, and
  checks only the packages that were added or moved against OSV.dev — known CVEs, and releases on
  the OpenSSF malicious-packages list, which are reported as critical. It also flags an install
  script that appears in an update (the signature of a hijacked maintainer account), packages
  fetched over HTTP, from git or from arbitrary URLs, and entries with no integrity hash. It sends
  only package names and versions to `api.osv.dev`; if OSV cannot be reached the report says the
  check did not run rather than reporting a clean result. A model reads past the fourth key in a config file; these do not, and they give the same
  answer twice. Their findings are merged and deduplicated with the model's, so one weakness that
  both notice arrives as **one** comment. Each scan can be switched off with `secret_scan` /
  `code_scan` / `dep_scan` (`FORGE_DEP_SCAN=0`), or with the `secret-scan` / `code-scan` / `dep-scan`
  inputs on the Action.
- **GitHub layer** (`src/github`) — vision image extraction, workspace clone/branch/commit/push,
  PR composer, diff-aware security review composer; wired to webhooks in `src/app.ts`.
- **Dismissal** — resolving a review conversation dismisses that finding for the pull request;
  `// forge-ignore: secrets — reason` on the line dismisses it everywhere. The marker is deliberately
  in the code rather than in a database: it arrives through review, and the next reader can see both
  the dismissal and the reason for it.

---

## 🧪 Testing

```bash
npm test         # vitest — 2,275 unit and integration tests
npm run typecheck
```

Everything is testable **without credentials**: a scripted fake provider drives the agent loop, and
each real adapter is verified via pure normalization functions + injected mock clients. CI runs
typecheck + tests + build on every push.

Coverage is weighted toward the logic that decides what the agent *does* — routing, filters, review
scoping, config parsing, and the workflow generator — because those are the parts that fail quietly
rather than loudly. A malformed `agent.yml`, an invalid regex in a filter, or a finding on a file the
PR never touched all have a test pinning the behaviour.

---

## 🗺️ Roadmap

- [x] Agent engine, 11 tools, sandbox, retries
- [x] 4 provider adapters + vision
- [x] GitHub App: issue→PR, PR review, security lens, @mentions
- [x] Review line-safety, `.github/agent.yml`, secret redaction, CI
- [x] Live provider smoke run (verified on Vertex Gemini 2.5 Pro)
- [x] Follow-up commits when @mentioned on a PR
- [x] Secure `forge setup` wizard (paste/point-to credentials, gitignored)
- [x] Recorded handler integration tests (mocked Octokit)
- [x] Cost tracking (per-run token + USD estimate)
- [x] CodeQL/SARIF ingestion (merge scanner findings into review)
- [x] Multi-pass self-review (agent critiques its own diff → draft PR on blockers)
- [x] npm-publishable package (`files`, bin, `prepublishOnly`)
- [x] GitHub Action distribution (per-org credentials, no server)
- [x] Sub-agents — orchestrator can delegate focused subtasks (depth-bounded)
- [x] Marketplace listing kit + privacy policy ([`deploy/MARKETPLACE.md`](./deploy/MARKETPLACE.md))
- [x] Spend caps + per-repository rate limiting
- [x] Findings → trackable issues, with fingerprints so a re-run does not refile them
- [x] Review thread resolution (no duplicate comments on a re-review)
- [x] Usage recording + dashboard (runs, turns, tools, findings, transcripts)
- [ ] Submit the Marketplace listing (needs the public, verified, hosted App — your step)

---

## 🔒 A note on provenance

ShipIT Forge is **original open-source code**. It does not copy or reuse any proprietary source. It
follows the same public, event-driven pattern as other GitHub coding bots, implemented from scratch.

## 🤝 Contributing

Issues and PRs welcome! Read **[CONTRIBUTING.md](./CONTRIBUTING.md)** for the dev setup, project layout,
how to add a provider, and the PR checklist. Use the **issue templates** (🐛 bug / 💡 feature) when
opening an issue. Run `npm test` before pushing — and feel free to let Forge review your PR. 😄

> `main` is protected: every change lands via PR, ShipIT Forge auto-reviews it (security + code), and a
> maintainer gives the final approval.

## 🔗 Related projects

- [**SHIPIT Agent**](https://github.com/shipiit/shipit_agent) — a clean, open-source Python runtime for building tool-using AI agents.

## License

[MIT](./LICENSE) © Rahul Raj

---

<div align="center">

<img src="./assets/logo.svg" alt="ShipIT Forge logo" width="84" height="84" />

### ShipIT Forge

**Autonomous GitHub coding agent** — fixes issues, opens PRs, reviews code with a security lens.

[🌐 Website](https://shipiit.github.io/forge/) &nbsp;·&nbsp; [📂 Examples](https://shipiit.github.io/forge/examples) &nbsp;·&nbsp; [📖 Docs](https://shipiit.github.io/forge/docs) &nbsp;·&nbsp; [⭐ GitHub](https://github.com/shipiit/forge)

<sub>Built by <a href="https://github.com/iamrraj">Rahul Raj</a> · MIT licensed · Made with 🔨</sub>

</div>
