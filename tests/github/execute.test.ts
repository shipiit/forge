import { describe, it, expect } from 'vitest';
import { mergeConfig } from '../../src/config.js';
import { execute, handlerDeps, scopedToken } from '../../src/github/execute.js';
import type { HandlerDeps } from '../../src/github/handlers.js';
import type { Work } from '../../src/github/plan.js';
import { realWorkspace } from '../../src/github/workspace.js';
import { pullRequest, say } from '../helpers/pullRequest.js';

describe('the token a run clones with', () => {
  const minted = (fail = 0) => {
    const asked: Array<Record<string, unknown>> = [];
    const auth = async (o: Record<string, unknown>) => {
      asked.push(o);
      if (asked.length <= fail) throw new Error('422 permissions not granted');
      return { token: `t${asked.length}` };
    };
    return { asked, auth };
  };

  it('is read-only and for one repository when the work only reads', async () => {
    const { asked, auth } = minted();
    expect(await scopedToken(auth, 'r', false, () => {})).toBe('t1');
    expect(asked[0]).toMatchObject({ type: 'installation', repositoryNames: ['r'], permissions: { contents: 'read' } });
  });

  it('keeps the write permissions, for one repository, when the work pushes', async () => {
    const { asked, auth } = minted();
    await scopedToken(auth, 'r', true, () => {});
    expect(asked[0]).toEqual({ type: 'installation', repositoryNames: ['r'] });
  });

  it('never falls back to every repository', async () => {
    const { asked, auth } = minted(1);
    expect(await scopedToken(auth, 'r', false, () => {})).toBe('t2');
    expect(asked.every((a) => Array.isArray(a.repositoryNames))).toBe(true);
    await expect(scopedToken(minted(2).auth, 'r', false, () => {})).rejects.toThrow(/422/);
  });

  it('refuses an answer without a token', async () => {
    await expect(scopedToken(async () => ({}), 'r', true, () => {})).rejects.toThrow(/no token/);
  });
});

describe('the settings a run gets', () => {
  const pr = pullRequest({ chat: () => say('') });
  const base = { octokit: pr.deps.octokit, client: pr.deps.client, token: 'tok_12345678', log: () => {} };

  it('come from agent.yml', () => {
    const d = handlerDeps(base, mergeConfig({ max_iterations: 9, ignore_paths: ['dist/**'], review_depth: 'deep', test_command: 'x', prove_findings: true }));
    expect(d).toMatchObject({ maxIterations: 9, ignorePaths: ['dist/**'], reviewDepth: 'deep', proveFindings: true, testCommand: 'x', selfReview: true });
  });

  it('and from the workflow, which wins', () => {
    const d = handlerDeps(base, mergeConfig({ max_iterations: 9 }), {
      allowedTools: ['search'], disallowedTools: [], maxTurns: 3, skillName: 's', extraPrompt: 'p',
    });
    expect(d).toMatchObject({ maxIterations: 3, skillName: 's', extraPrompt: 'p', toolSelection: { allowed: ['search'] } });
  });

  it('push through the API when commits have to be signed', async () => {
    expect(handlerDeps(base, mergeConfig({})).workspace).toBeUndefined();
    const ops = handlerDeps(base, mergeConfig({ signed_commits: true })).workspace;
    expect(ops?.pushBranch).toBeTypeOf('function');
    expect(ops?.pushBranch).not.toBe(realWorkspace.pushBranch);
  });

  it('include another model to verify with, when one is chosen', () => {
    expect(handlerDeps(base, mergeConfig({})).verifier).toBeUndefined();
    expect(handlerDeps(base, mergeConfig({ verify_provider: 'Acme' })).verifier?.problem).toContain('Unknown provider: acme');
  });

  it('post through a client that removes the token from whatever is written', async () => {
    const d = handlerDeps(base, mergeConfig({}));
    await d.octokit.rest.issues.createComment({ owner: 'o', repo: 'r', body: 'the token is tok_12345678' });
    expect(pr.seen.posted.at(-1)).toBe('the token is [REDACTED]');
  });
});

describe('running the plan', () => {
  const work = (name: string, run: Work['run'] = async () => {}): Work => ({ name, flow: 'review', writes: false, owner: 'o', repo: 'r', run });
  const deps = pullRequest({ chat: () => say('') }).deps;
  const go = (list: Work[], over = {}) =>
    execute(list, { surface: 'action', trigger: 'x', log: () => {}, depsFor: async () => deps, ...over });

  it('runs in order and gives each its own token', async () => {
    const order: string[] = [];
    const asked: boolean[] = [];
    await go(
      [work('scan', async () => void order.push('scan')), { ...work('fix', async () => void order.push('fix')), writes: true }],
      { depsFor: async (w: Work): Promise<HandlerDeps> => { asked.push(w.writes); return deps; } },
    );
    expect(order).toEqual(['scan', 'fix']);
    expect(asked).toEqual([false, true]);
  });

  it('opens no run for work that turns out not to be needed', async () => {
    const ran: string[] = [];
    const lines: string[] = [];
    await go(
      [{ ...work('idle', async () => void ran.push('idle')), wanted: async () => false }, { ...work('needed', async () => void ran.push('needed')), wanted: async () => true }],
      { log: (m: string) => void lines.push(m) },
    );
    expect(ran).toEqual(['needed']);
    expect(lines).toContain('idle: nothing to do');
  });

  it('does the rest when one part fails, and still fails', async () => {
    const order: string[] = [];
    await expect(
      go([work('scan', async () => { throw new Error('scan broke'); }), work('review', async () => void order.push('review'))]),
    ).rejects.toThrow('scan broke');
    expect(order).toEqual(['review']);
  });
});
