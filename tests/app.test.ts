import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import type { Probot } from 'probot';
import app from '../src/app.js';
import { pullRequest, say } from './helpers/pullRequest.js';

type Handler = (context: unknown) => Promise<void>;

/** The App as Probot loads it, with one event delivered to it. */
function installed(config: unknown = null) {
  const handlers = new Map<string, Handler>();
  const lines: string[] = [];
  const log = { info: (m: string) => void lines.push(m), warn: () => {}, error: () => {} };
  app({ on: (events: string[], fn: Handler) => events.forEach((e) => handlers.set(e, fn)), log } as unknown as Probot);
  const { deps, seen } = pullRequest({ viewer: 'shipit-forge[bot]', chat: () => say('[]') });
  const asked: Array<Record<string, unknown>> = [];
  const octokit = {
    ...deps.octokit,
    rest: { ...deps.octokit.rest, repos: { getCollaboratorPermissionLevel: async (p: { username: string }) => ({ data: { permission: p.username === 'owner' ? 'admin' : 'read' } }) } },
    auth: async (o: Record<string, unknown>) => {
      asked.push(o);
      throw new Error('stop here');
    },
  };
  const deliver = (name: string, payload: object) =>
    handlers.get(name)!({
      name,
      octokit,
      log,
      config: async () => config,
      payload: { repository: { owner: { login: 'o' }, name: 'r', default_branch: 'main' }, ...payload },
    });
  return { handlers, deliver, asked, lines, seen };
}

const comment = (login: string) => ({ action: 'created', issue: { number: 1, title: 't', body: '' }, comment: { body: '/fix' }, sender: { login } });

beforeEach(() => vi.stubEnv('LLM_PROVIDER', 'fake'));
afterEach(() => vi.unstubAllEnvs());

describe('the App', () => {
  it('listens for everything that can start work', () => {
    expect([...installed().handlers.keys()].sort()).toEqual(
      ['check_run', 'check_suite', 'issue_comment', 'issues', 'pull_request', 'pull_request_review', 'pull_request_review_comment', 'push', 'release', 'repository_dispatch', 'workflow_run'],
    );
  });

  it('starts nothing for somebody without write access', async () => {
    const t = installed();
    await t.deliver('issue_comment', comment('stranger'));
    expect(t.asked).toEqual([]);
  });

  it('asks for a token for this repository only, then does the work', async () => {
    const t = installed();
    await expect(t.deliver('issue_comment', comment('owner'))).rejects.toThrow('stop here');
    expect(t.asked[0]).toEqual({ type: 'installation', repositoryNames: ['r'] });
    expect(t.lines.some((l) => l.includes('starting fix for o/r'))).toBe(true);
  });

  it('follows agent.yml: a draft is scanned, never reviewed', async () => {
    const t = installed();
    const pull_request = { number: 1, title: 'T', body: '', draft: true, head: { ref: 'f', sha: 'h' }, base: { ref: 'main', sha: 'b' } };
    await expect(t.deliver('pull_request', { action: 'opened', pull_request })).rejects.toThrow();
    expect(t.lines.filter((l) => l.startsWith('starting'))).toEqual(['starting scan for o/r']);
    const off = installed({ secret_scan: false, code_scan: false, dep_scan: false });
    await off.deliver('pull_request', { action: 'opened', pull_request });
    expect(off.asked).toEqual([]);
  });

  it('ignores events nothing listens for', async () => {
    const t = installed();
    await t.deliver('push', { ref: 'refs/tags/v1', commits: [] });
    expect(t.asked).toEqual([]);
  });
});
