import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { simpleGit } from 'simple-git';
import type { HandlerDeps } from '../../src/github/handlers.js';
import type { OctokitLike } from '../../src/github/pr.js';
import type { ChatRequest, ChatResult, LLMClient } from '../../src/providers/types.js';
import type { WorkspacePort } from '../../src/github/workspace.js';

export const HEAD = 'b'.repeat(40);
export const DIFF = 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-x=1\n+x=2\n';

export interface FakeThread {
  id: string;
  body: string;
  login: string;
  type?: 'Bot' | 'User';
  resolved?: boolean;
  path?: string;
}

export interface InlineComment {
  id: number;
  in_reply_to_id?: number;
  user: { login: string; type?: string };
  author_association?: string;
  body: string;
  path?: string;
  line?: number | null;
  diff_hunk?: string;
}

export interface World {
  /** What `viewer` answers; undefined makes GraphQL identity lookups fail. */
  viewer?: string;
  comments?: Array<{ id: number; login: string; body: string }>;
  threads?: FakeThread[];
  /** Inline review comments, as REST lists them. */
  inline?: InlineComment[];
  diff?: string;
  /** GitHub's answer to "what changed since the last review". */
  compare?: { status: string; files: Array<{ filename: string }> };
  files?: Record<string, string>;
  chat: (turn: number, req: ChatRequest) => ChatResult | Error;
  deps?: Partial<HandlerDeps>;
  /** What git reports the agent changed; undefined means it changed nothing. */
  changed?: string;
}

export const usage = { inputTokens: 1, outputTokens: 1 };
export const say = (text: string, stopReason: ChatResult['stopReason'] = 'end'): ChatResult => ({ text, toolCalls: [], usage, stopReason });
export const look = (text = 'Looking.'): ChatResult => ({ text, toolCalls: [{ id: 't', name: 'list_dir', args: {} }], usage, stopReason: 'tool_use' });

/** One pull request on a fake GitHub, with a scripted model, for driving a whole flow. */
export function pullRequest(w: World) {
  const seen = {
    reviews: [] as Array<{ event: string; body: string; comments: Array<{ body: string }> }>,
    checks: [] as Array<{ output: { title: string; summary: string; text: string } }>,
    posted: [] as string[],
    edits: [] as Array<{ id: number; body: string }>,
    resolved: [] as string[],
    requests: [] as ChatRequest[],
    replies: [] as Array<{ comment_id: number; body: string }>,
    prs: [] as Array<{ title: string; body: string; draft: boolean }>,
    pushed: [] as string[],
  };
  const client: LLMClient = {
    id: 'fake',
    model: 'fake',
    supportsVision: false,
    async chat(req) {
      seen.requests.push(structuredClone(req));
      const out = w.chat(seen.requests.length, req);
      if (out instanceof Error) throw out;
      return out;
    },
  };
  const octokit = {
    rest: {
      pulls: {
        get: async () => ({ data: { title: 'T', body: '', head: { ref: 'f', sha: HEAD, repo: { full_name: 'o/r' } }, base: { ref: 'main', sha: 'a'.repeat(40) } } }),
        list: async () => ({ data: [] }),
        create: async (p: (typeof seen.prs)[number]) => {
          seen.prs.push(p);
          return { data: { number: 42, html_url: 'https://github.com/o/r/pull/42' } };
        },
        createReview: async (p: (typeof seen.reviews)[number]) => void seen.reviews.push(p),
      },
      issues: {
        createComment: async (p: { body: string }) => {
          seen.posted.push(p.body);
          return { data: { id: 900 } };
        },
        updateComment: async (p: { comment_id: number; body: string }) => void seen.edits.push({ id: p.comment_id, body: p.body }),
        listComments: async () => ({ data: (w.comments ?? []).map((c) => ({ id: c.id, body: c.body, user: { login: c.login } })) }),
      },
      checks: { create: async (p: (typeof seen.checks)[number]) => void seen.checks.push(p) },
      repos: {},
    },
    request: async (route: string, p: { comment_id: number; body: string }) => {
      if (route.includes('/replies')) return { data: void seen.replies.push(p) };
      if (route.includes('/comments')) return { data: w.inline ?? [] };
      return { data: route.includes('compare') ? (w.compare ?? { status: 'ahead', files: [{ filename: 'a.js' }] }) : (w.diff ?? DIFF) };
    },
    graphql: async (query: string, v: { threadId?: string }) => {
      if (query.includes('viewer')) {
        if (!w.viewer) throw new Error('viewer unavailable');
        return { viewer: { login: w.viewer } };
      }
      if (query.includes('resolveReviewThread')) return void seen.resolved.push(v.threadId ?? '');
      return {
        repository: {
          pullRequest: {
            reviewThreads: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: (w.threads ?? []).map((t) => ({
                id: t.id,
                isResolved: t.resolved ?? false,
                path: t.path ?? 'a.js',
                comments: { nodes: [{ body: t.body, author: { login: t.login, __typename: t.type ?? 'Bot' } }] },
              })),
            },
          },
        },
      };
    },
  } as unknown as OctokitLike;
  const workspace: WorkspacePort = {
    async clone() {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-pr-'));
      for (const [f, text] of Object.entries(w.files ?? { 'a.js': 'x=2\n' })) await fs.writeFile(path.join(dir, f), text);
      return { dir, git: simpleGit(dir), cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
    },
    async createBranch() {},
    async commitAll() { return w.changed !== undefined; },
    async pushBranch(_ws, branch) { seen.pushed.push(branch); },
    async diffHead() { return w.changed ?? ''; },
    async commitSubjects() { return ''; },
  };
  const deps: HandlerDeps = { octokit, client, token: 't', log: () => {}, workspace, scanners: [], ...w.deps };
  return { deps, seen, lastEdit: () => seen.edits.at(-1)?.body ?? '' };
}
