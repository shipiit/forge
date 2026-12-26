import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { handleSteward, type HandlerDeps } from '../../../src/github/handlers.js';
import { parseSteward, renderSteward } from '../../../src/github/steward.js';
import { realWorkspace } from '../../../src/github/workspace.js';
import { mergeRepo, type MergeRepo } from '../../helpers/mergeRepo.js';
import { HEAD, pullRequest, say } from '../../helpers/pullRequest.js';

/** The steward and real git together: what ends up on the branch is what counts. */

let repo: MergeRepo;
beforeEach(async () => {
  repo = await mergeRepo();
});
afterEach(() => repo.done());

const steward = (on = true) => ({ id: 70, login: 'shipit-forge[bot]', body: renderSteward({ on, pushes: 0, log: [] }, 10) });

/** `resolve` is what the model does to the checkout. */
async function run(resolve: (dir: string, comments: Array<ReturnType<typeof steward>>) => Promise<void>, broken?: number, forPull?: HandlerDeps['forPull']) {
  let dir = '';
  const comments = [steward()];
  const t = pullRequest({
    viewer: 'shipit-forge[bot]',
    comments,
    chat: () => say('Kept both.'),
    deps: {
      sleep: async () => {},
      ...(forPull ? { forPull } : {}),
      workspace: {
        ...realWorkspace,
        clone: async ({ ref }) => {
          const ws = await repo.clone(ref);
          dir = ws.dir;
          return ws;
        },
      },
    },
  });
  const chat = t.deps.client.chat.bind(t.deps.client);
  t.deps.client.chat = async (req) => {
    await resolve(dir, comments);
    return chat(req);
  };
  t.deps.octokit.rest.pulls.get = async (p) => {
    if (p.pull_number === broken) throw new Error('this one is broken');
    return { data: { title: 'T', body: '', state: 'open', mergeable: false, head: { ref: 'feature', sha: HEAD, repo: { full_name: 'o/r' } }, base: { ref: 'main', sha: 'a'.repeat(40) } } };
  };
  t.deps.octokit.rest.pulls.list = async () => ({ data: [...(broken ? [broken] : []), 1].map((number) => ({ number, html_url: 'u', labels: [{ name: 'forge:steward' }] })) });
  const failure = await handleSteward(t.deps, { owner: 'o', repo: 'r', mentionHandle: '@shipit-forge', task: { kind: 'base', branch: 'main' } }).then(() => undefined, (err: Error) => err.message);
  return { ...t, failure, state: () => parseSteward(t.seen.edits.at(-1)?.body) };
}

describe('resolving conflicts with the base branch', () => {
  it('pushes a merge of both sides, and says which files it resolved', async () => {
    await repo.commit({ 'a.txt': 'theirs\n', 'b.txt': 'news\n' }, 'theirs');
    await repo.push();
    const t = await run((dir) => fs.writeFile(path.join(dir, 'a.txt'), 'both\n'));
    expect(JSON.stringify(t.seen.requests[0])).toContain('- a.txt');
    await repo.git('fetch', '-q', 'origin');
    expect(await repo.git('show', 'origin/feature:a.txt')).toBe('both');
    expect(await repo.git('show', 'origin/feature:b.txt')).toBe('news');
    expect((await repo.git('rev-list', '--parents', '-n1', 'origin/feature')).split(' ')).toHaveLength(3);
    expect(t.seen.posted[0]).toContain('resolved conflicts in `a.txt`');
    expect(t.state()).toMatchObject({ on: true, pushes: 1 });
  });

  it.each<[string, Record<string, string | null>, (dir: string) => Promise<void>]>([
    ['markers are left', { 'a.txt': 'theirs\n' }, async () => {}],
    ['a file one side deleted was not dealt with', { 'a.txt': null }, async () => {}],
  ])('pushes nothing when %s, and hands it to a person', async (_why, theirs, resolve) => {
    await repo.commit(theirs, 'theirs');
    await repo.push();
    const before = await repo.remoteHead('feature');
    const t = await run(resolve);
    expect(await repo.remoteHead('feature')).toBe(before);
    expect(t.seen.posted[0]).toContain('could not resolve `a.txt`');
    expect(t.state()).toMatchObject({ on: true, pushes: 0 });
  });

  it('does the work as that pull request, which may have nothing left to spend', async () => {
    await repo.commit({ 'a.txt': 'theirs\n' }, 'theirs');
    await repo.push();
    const before = await repo.remoteHead('feature');
    const asked: number[] = [];
    const t = await run(async () => {}, undefined, async (at) => void asked.push(at.pullNumber));
    expect(asked).toEqual([1]);
    expect(t.seen.requests).toEqual([]);
    expect(await repo.remoteHead('feature')).toBe(before);
  });

  it('tells the model which files git wrote no markers in', async () => {
    await repo.commit({ 'a.txt': null }, 'theirs');
    await repo.push();
    const t = await run((dir) => fs.rm(path.join(dir, 'a.txt')));
    expect(JSON.stringify(t.seen.requests[0])).toMatch(/no markers[^"]*a\.txt/);
    await repo.git('fetch', '-q', 'origin');
    expect(await repo.git('ls-tree', '--name-only', 'origin/feature')).not.toContain('a.txt');
  });

  it('goes on to the next pull request when one cannot be read, and still reports it', async () => {
    await repo.commit({ 'a.txt': 'theirs\n' }, 'theirs');
    await repo.push();
    const before = await repo.remoteHead('feature');
    const t = await run((dir) => fs.writeFile(path.join(dir, 'a.txt'), 'both\n'), 9);
    expect(t.failure).toBe('this one is broken');
    expect(await repo.remoteHead('feature')).not.toBe(before);
  });

  it('pushes nothing when it was stopped while it worked', async () => {
    await repo.commit({ 'a.txt': 'theirs\n' }, 'theirs');
    await repo.push();
    const before = await repo.remoteHead('feature');
    const t = await run(async (dir, comments) => {
      comments[0] = steward(false);
      await fs.writeFile(path.join(dir, 'a.txt'), 'both\n');
    });
    expect(await repo.remoteHead('feature')).toBe(before);
    expect(t.seen.posted).toEqual([]);
  });
});
