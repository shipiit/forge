import { describe, it, expect } from 'vitest';
import { redactOutgoing } from '../../src/github/outgoing.js';
import type { OctokitLike } from '../../src/github/pr.js';

const TOKEN = 'opaque-installation-token-4711';

function fake() {
  const calls: Array<[string, unknown]> = [];
  const rec = (name: string) => async (p: unknown) => {
    calls.push([name, p]);
    return { data: { id: 1 } };
  };
  const listFiles = Object.assign(rec('listFiles'), { endpoint: { url: '/files' } });
  const octokit = {
    rest: {
      issues: { createComment: rec('createComment'), updateComment: rec('updateComment'), create: rec('create'), listComments: rec('listComments') },
      pulls: { createReview: rec('createReview'), create: rec('pulls.create'), listFiles },
      checks: { create: rec('checks.create') },
      repos: { updateRelease: rec('updateRelease') },
    },
    request: async (route: string, p: unknown) => rec(route)(p),
    graphql: async (q: string, v: unknown) => rec(q)(v),
    paginate: async (fn: unknown) => fn,
  } as unknown as OctokitLike;
  return { octokit, calls, listFiles };
}

describe('redactOutgoing', () => {
  it('redacts a secret in every field of a write, however deep', async () => {
    const { octokit, calls } = fake();
    const safe = redactOutgoing(octokit, [TOKEN]);
    await safe.rest.pulls.createReview({
      owner: 'o', repo: 'r', pull_number: 1, event: 'COMMENT', body: `found ${TOKEN}`,
      comments: [{ path: 'a.ts', line: 3, body: `\`\`\`suggestion\n${TOKEN}\n\`\`\`` }],
    });
    await safe.rest.checks.create?.({ owner: 'o', repo: 'r', output: { summary: TOKEN, annotations: [{ message: TOKEN, start_line: 2 }] } });
    expect(JSON.stringify(calls)).not.toContain(TOKEN);
    expect(calls[0]![1]).toMatchObject({ owner: 'o', pull_number: 1, comments: [{ path: 'a.ts', line: 3 }] });
    expect(calls[1]![1]).toMatchObject({ output: { annotations: [{ start_line: 2 }] } });
  });

  it('covers comments, issues, pull requests, releases, raw writes and mutations', async () => {
    const { octokit, calls } = fake();
    const safe = redactOutgoing(octokit, [TOKEN]);
    await safe.rest.issues.createComment({ owner: 'o', repo: 'r', issue_number: 1, body: TOKEN });
    await safe.rest.issues.updateComment({ owner: 'o', repo: 'r', comment_id: 1, body: TOKEN });
    await safe.rest.issues.create?.({ owner: 'o', repo: 'r', title: TOKEN, body: TOKEN });
    await safe.rest.pulls.create({ owner: 'o', repo: 'r', title: TOKEN, body: TOKEN, head: 'h', base: 'b' });
    await safe.rest.repos.updateRelease?.({ owner: 'o', repo: 'r', release_id: 1, body: TOKEN });
    await safe.request('POST /repos/{owner}/{repo}/x', { body: TOKEN });
    await safe.graphql?.('mutation($b: String!) { x }', { b: TOKEN });
    expect(calls).toHaveLength(7);
    expect(JSON.stringify(calls)).not.toContain(TOKEN);
  });

  it('leaves reads exactly as they were, so pagination still recognises them', async () => {
    const { octokit, listFiles } = fake();
    const safe = redactOutgoing(octokit, [TOKEN]);
    expect(safe.rest.pulls.listFiles).toBe(listFiles);
    expect(await safe.paginate?.(safe.rest.pulls.listFiles as never, {})).toBe(listFiles);
  });

  it('reports a missing optional method as missing', () => {
    const { octokit } = fake();
    expect(redactOutgoing(octokit, []).rest.issues.addLabels).toBeUndefined();
  });
});
