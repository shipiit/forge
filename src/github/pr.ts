/** Thin wrappers over the GitHub REST API for opening PRs and posting reviews. */

export interface OctokitLike {
  rest: {
    pulls: {
      create(params: Record<string, unknown>): Promise<{ data: { number: number; html_url: string } }>;
      createReview(params: Record<string, unknown>): Promise<unknown>;
      get(params: Record<string, unknown>): Promise<{ data: { state?: string; draft?: boolean; user?: { login: string } | null; mergeable?: boolean | null; body: string | null; title: string; head: { ref: string; sha: string; repo?: { full_name?: string } | null }; base: { ref: string; sha?: string } } }>;
      list(params: Record<string, unknown>): Promise<{ data: Array<{ number: number; html_url: string; labels?: Array<{ name?: string }> }> }>;
      listReviewComments?(params: Record<string, unknown>): Promise<unknown>;
      /**
       * Optional: the files a pull request changed. The scan gates on these,
       * so that enabling it does not block every merge on historic findings.
       * Absent, the gate covers the whole tree — stricter, never looser.
       */
      listFiles?(params: Record<string, unknown>): Promise<{ data: Array<{ filename: string }> }>;
    };
    issues: {
      createComment(params: Record<string, unknown>): Promise<{ data: { id: number; html_url?: string } }>;
      updateComment(params: Record<string, unknown>): Promise<unknown>;
      listComments(params: Record<string, unknown>): Promise<{ data: Array<{ user: { login: string } | null; body?: string }> }>;
      /** Optional: persists a per-PR review subscription as a label. */
      addLabels?(params: Record<string, unknown>): Promise<unknown>;
      removeLabel?(params: Record<string, unknown>): Promise<unknown>;
      /** Optional: how a scheduled routine reports when it has no thread. */
      create?(params: Record<string, unknown>): Promise<{ data: { number: number; html_url: string } }>;
      /** Optional: used to avoid filing an issue for a finding already tracked. */
      listForRepo?(params: Record<string, unknown>): Promise<{ data: Array<{ body?: string | null }> }>;
    };
    checks: {
      /** Optional: forge degrades to a plain review when the app lacks Checks:write. */
      create?(params: Record<string, unknown>): Promise<unknown>;
      listForRef(params: Record<string, unknown>): Promise<{
        data: { check_runs: Array<{ id: number; app?: { slug?: string } | null; name: string; conclusion: string | null; details_url?: string; output?: { title?: string | null; summary?: string | null; text?: string | null } }> };
      }>;
    };
    repos: {
      listCommits(params: Record<string, unknown>): Promise<{ data: Array<{ commit: { message: string } }> }>;
      /** Optional: release-notes generation is skipped when unavailable. */
      updateRelease?(params: Record<string, unknown>): Promise<unknown>;
      /** Who may start a run from a comment. Absent means nobody may. */
      getCollaboratorPermissionLevel?(params: Record<string, unknown>): Promise<{
        data: { permission?: string; role_name?: string };
      }>;
    };
    dependabot?: {
      listAlertsForRepo(params: Record<string, unknown>): Promise<{ data: unknown[] }>;
    };
  };
  request(route: string, params: Record<string, unknown>): Promise<{ data: unknown }>;
  /**
   * Optional: follows `Link` headers. A pull request touching more than one
   * page of files would otherwise look as though it changed only the first
   * hundred, and a finding on file 101 would stop gating.
   */
  paginate?<T>(route: unknown, params: Record<string, unknown>): Promise<T[]>;
  /** Optional: thread resolution has no REST equivalent, so it needs GraphQL. */
  graphql?(query: string, variables?: Record<string, unknown>): Promise<unknown>;
}

export interface OpenPrParams {
  owner: string;
  repo: string;
  title: string;
  body: string;
  head: string;
  base: string;
  draft?: boolean;
}

export async function openPullRequest(
  octokit: OctokitLike,
  params: OpenPrParams,
): Promise<{ number: number; url: string }> {
  const res = await octokit.rest.pulls.create({
    owner: params.owner,
    repo: params.repo,
    title: params.title,
    body: params.body,
    head: params.head,
    base: params.base,
    draft: params.draft ?? false,
  });
  return { number: res.data.number, url: res.data.html_url };
}

/** Compose the PR body for a fix, linking the originating issue. */
export function composeFixPrBody(opts: {
  issueNumber: number;
  summary: string;
  testsPassed: boolean | null;
  testOutput?: string;
}): string {
  const verify =
    opts.testsPassed === null
      ? 'No test suite was detected, so changes were not automatically verified.'
      : opts.testsPassed
        ? '✅ Project tests pass after the change.'
        : '⚠️ Project tests did **not** pass — opening as a draft for review.';
  return (
    `## What ${process.env.FORGE_DISPLAY_NAME || 'ShipIT Forge'} did\n\n` +
    `${opts.summary}\n\n` +
    `## Verification\n\n${verify}\n` +
    (opts.testOutput ? `\n<details><summary>test output</summary>\n\n\`\`\`\n${opts.testOutput}\n\`\`\`\n</details>\n` : '') +
    `\n---\nCloses #${opts.issueNumber}\n`
  );
}

/** Fetch a PR's unified diff via the `application/vnd.github.v3.diff` media type. */
export async function fetchPrDiff(
  octokit: OctokitLike,
  owner: string,
  repo: string,
  pull_number: number,
): Promise<string> {
  const res = await octokit.request('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
    owner,
    repo,
    pull_number,
    headers: { accept: 'application/vnd.github.v3.diff' },
  });
  return res.data as string;
}
