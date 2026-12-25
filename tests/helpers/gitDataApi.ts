import { execa } from 'execa';
import path from 'node:path';
import type { OctokitLike } from '../../src/github/pr.js';

interface Entry { path: string; mode: string; type: string; sha: string | null }
const status = (code: number, message: string) => Object.assign(new Error(message), { status: code });

/** GitHub's Git Data API over a real bare repository, so what it accepts is what git accepts. */
export function gitDataApi(bare: string, opts: { signs?: boolean; corrupt?: boolean } = {}) {
  const calls: Array<{ route: string; params: Record<string, unknown> }> = [];
  let index = 0;
  const git = async (args: string[], input?: string | Buffer, env: Record<string, string> = {}): Promise<string> =>
    (await execa('git', ['-c', 'user.name=forge[bot]', '-c', 'user.email=bot@x', ...args], { cwd: bare, env, ...(input === undefined ? {} : { input }) })).stdout;

  const routes: Record<string, (p: Record<string, unknown>) => Promise<unknown>> = {
    'POST /repos/{owner}/{repo}/git/blobs': async (p) => {
      if (p.encoding !== 'base64') throw status(422, 'encoding');
      const content = Buffer.from(String(p.content), 'base64');
      return { sha: await git(['hash-object', '-w', '--stdin'], opts.corrupt ? Buffer.concat([content, Buffer.from('!')]) : content) };
    },
    'POST /repos/{owner}/{repo}/git/trees': async (p) => {
      const env = { GIT_INDEX_FILE: path.join(bare, `index-${index++}`) };
      await git(['read-tree', String(p.base_tree)], undefined, env);
      const lines = (p.tree as Entry[]).map((e) => (e.sha === null ? `0 ${'0'.repeat(40)}\t${e.path}` : `${e.mode} ${e.sha}\t${e.path}`));
      await git(['update-index', '-z', '--index-info'], lines.map((l) => `${l}\0`).join(''), env);
      return { sha: await git(['write-tree'], undefined, env) };
    },
    'POST /repos/{owner}/{repo}/git/commits': async (p) => {
      const parents = (p.parents as string[]).flatMap((sha) => ['-p', sha]);
      return { sha: await git(['commit-tree', String(p.tree), ...parents], String(p.message)), verification: { verified: opts.signs ?? true } };
    },
    'POST /repos/{owner}/{repo}/git/refs': async (p) => git(['update-ref', String(p.ref), String(p.sha), '0'.repeat(40)]).catch(() => { throw status(422, 'Reference already exists'); }),
    'PATCH /repos/{owner}/{repo}/git/refs/{ref}': async (p) => {
      const ref = `refs/${String(p.ref)}`;
      const ahead = await git(['merge-base', '--is-ancestor', ref, String(p.sha)]).then(() => true, () => false);
      if (!ahead && !p.force) throw status(422, 'Update is not a fast forward');
      return git(['update-ref', ref, String(p.sha)]);
    },
  };
  const request = async (route: string, params: Record<string, unknown>) => {
    calls.push({ route, params });
    const answer = routes[route];
    if (!answer) throw status(404, `no such route: ${route}`);
    return { data: await answer(params) };
  };
  return { octokit: { request } as unknown as OctokitLike, calls, count: (what: string) => calls.filter((c) => c.route.endsWith(what)).length, git };
}
