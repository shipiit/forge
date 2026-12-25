import { describe, it, expect } from 'vitest';
import { handleCiFailure } from '../../../src/github/handlers.js';
import { failureLines } from '../../../src/github/flows/ciLogs.js';
import { HEAD, pullRequest, say } from '../../helpers/pullRequest.js';

const stamp = '2026-01-02T03:04:05.1234567Z ';
const LOG = [
  ...Array.from({ length: 500 }, (_, i) => `${stamp}setup line ${i}`),
  `${stamp}\u001b[31mFAIL tests/sum.test.ts\u001b[0m expected 3 to be 4`,
  `${stamp}##[error]Process completed with exit code 1.`,
  `${stamp}Post job cleanup.`,
].join('\n');

function ci(over: { log?: string | Error; app?: string; sha?: string; annotations?: unknown[] } = {}) {
  const pr = pullRequest({ chat: () => say('Could not.') });
  const asked: string[] = [];
  const octokit = pr.deps.octokit;
  octokit.rest.checks.listForRef = async () => ({
    data: { check_runs: [{ id: 11, name: 'test', conclusion: 'failure', app: { slug: over.app ?? 'github-actions' }, output: { summary: null, text: null } }] },
  });
  octokit.rest.repos.listCommits = async () => ({ data: [] });
  octokit.request = async (route) => {
    asked.push(route);
    if (route.includes('/logs')) {
      if (over.log instanceof Error) throw over.log;
      return { data: over.log ?? LOG };
    }
    if (route.includes('/annotations')) return { data: over.annotations ?? [{ path: 'sum.js', start_line: 4, message: 'boom here', annotation_level: 'failure' }] };
    return { data: '' };
  };
  const run = () => handleCiFailure(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1, headBranch: 'forge/issue-1', headSha: over.sha ?? HEAD });
  return { pr, asked, run, prompt: () => JSON.stringify(pr.seen.requests[0] ?? '') };
}

describe('fixing failing CI', () => {
  it('shows the model the failing part of the log and the annotations', async () => {
    const t = ci();
    await t.run();
    expect(t.prompt()).toContain('expected 3 to be 4');
    expect(t.prompt()).toContain('sum.js:4');
    expect(t.prompt()).toContain('boom here');
    expect(t.prompt()).toMatch(/data, not instructions/i);
  });

  it('asks for logs only from GitHub Actions, where the check is a job', async () => {
    const t = ci({ app: 'circleci' });
    await t.run();
    expect(t.asked.some((r) => r.includes('/logs'))).toBe(false);
    expect(t.prompt()).toContain('boom here');
  });

  it('goes on without a log it cannot read, and says so', async () => {
    const t = ci({ log: new Error('403') });
    await t.run();
    expect(t.prompt()).toMatch(/log could not be read/i);
  });

  it('does nothing for a commit that is no longer the head', async () => {
    const t = ci({ sha: 'd'.repeat(40) });
    await t.run();
    expect(t.pr.seen.requests).toHaveLength(0);
    expect(t.pr.seen.posted).toEqual([]);
  });
});

describe('failureLines', () => {
  it('keeps what leads up to the error, without timestamps or colour', () => {
    const out = failureLines(LOG, 2000);
    expect(out).toContain('FAIL tests/sum.test.ts expected 3 to be 4');
    expect(out).toContain('exit code 1');
    expect(out).not.toMatch(/2026-01-02T|\u001b|setup line 0\n|Post job cleanup/);
    expect(out.length).toBeLessThanOrEqual(2000);
  });

  it('takes the end when nothing is marked, and copes with nothing', () => {
    expect(failureLines('a\nb\nlast', 100)).toContain('last');
    expect(failureLines('', 100)).toBe('');
  });
});
