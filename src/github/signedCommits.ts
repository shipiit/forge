import type { OctokitLike } from './pr.js';
import { realWorkspace, type RepoRef, type Workspace, type WorkspacePort } from './workspace.js';

/**
 * Pushing through GitHub's API, so GitHub signs the commits.
 *
 * Git over HTTPS sends commits as they are, and Forge holds no signing key. A
 * commit made through the API with an App's or a workflow's token, naming no
 * author of its own, is signed by GitHub and shown as verified. A branch rule
 * that requires signatures then accepts Forge's work.
 *
 * Forge still commits locally, so everything checked there holds. This sends
 * the same trees again and compares their ids, which are hashes of the content.
 */

const AT_ONCE = 5;
const SUBMODULE = '160000';

interface Change {
  path: string;
  mode: string;
  /** Null when the file is gone. */
  sha: string | null;
}

type Api = (route: string, params: Record<string, unknown>) => Promise<unknown>;

const field = (value: unknown, name: string): unknown => (typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined);

function shaOf(answer: unknown): string {
  const sha = field(answer, 'sha');
  if (typeof sha !== 'string') throw new Error('GitHub answered without the id of what it stored');
  return sha;
}

/** `git diff-tree --raw -z`: a line of modes and ids, then the path, each ended by a NUL. */
export function readRawDiff(out: string): Change[] {
  const parts = out.split('\0');
  const changes: Change[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const meta = /^:\d+ (\d+) [0-9a-f]+ ([0-9a-f]+) ([A-Z])/.exec(parts[i] ?? '');
    const path = parts[i + 1];
    if (!meta?.[1] || !meta[2] || !path) throw new Error('could not read what the commit changes');
    changes.push({ path, mode: meta[1], sha: meta[3] === 'D' ? null : meta[2] });
  }
  return changes;
}

const changesFrom = async (ws: Workspace, parent: string, commit: string): Promise<Change[]> =>
  readRawDiff(await ws.git.raw(['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', parent, commit]));

/** Copy one local commit to GitHub on top of `parent`, and return its id there. */
async function sendCommit(ws: Workspace, api: Api, commit: string, sent: Map<string, string>, log: (msg: string) => void): Promise<string> {
  const git = async (...args: string[]) => (await ws.git.raw(args)).trim();
  const parents = (await git('log', '-1', '--format=%P', commit)).split(' ').filter(Boolean);
  const [first, ...others] = parents;
  if (!first) throw new Error('a commit without a parent cannot be sent through the API');
  const changes = await changesFrom(ws, first, commit);

  // What a merge took unchanged from the other side is on GitHub already.
  let own = changes.filter((c) => c.sha !== null && c.mode !== SUBMODULE);
  for (const other of others) {
    const differs = new Set((await changesFrom(ws, other, commit)).map((c) => c.path));
    own = own.filter((c) => differs.has(c.path));
  }
  const blobs = [...new Set(own.flatMap((c) => c.sha ?? []))];
  for (let i = 0; i < blobs.length; i += AT_ONCE) {
    await Promise.all(
      blobs.slice(i, i + AT_ONCE).map(async (sha) => {
        const content = await ws.git.binaryCatFile(['blob', sha]);
        const stored = shaOf(await api('POST /repos/{owner}/{repo}/git/blobs', { content: Buffer.from(content).toString('base64'), encoding: 'base64' }));
        if (stored !== sha) throw new Error('GitHub did not store a file as it was committed; nothing was pushed');
      }),
    );
  }

  const tree = await git('rev-parse', `${commit}^{tree}`);
  if (changes.length > 0) {
    const stored = shaOf(
      await api('POST /repos/{owner}/{repo}/git/trees', {
        base_tree: await git('rev-parse', `${first}^{tree}`),
        tree: changes.map((c) => ({ path: c.path, mode: c.sha === null ? '100644' : c.mode, type: c.mode === SUBMODULE ? 'commit' : 'blob', sha: c.sha })),
      }),
    );
    if (stored !== tree) throw new Error('GitHub did not store the commit as it was made; nothing was pushed');
  }
  const made = await api('POST /repos/{owner}/{repo}/git/commits', {
    message: (await ws.git.raw(['log', '-1', '--format=%B', commit])).trimEnd(),
    tree,
    parents: [sent.get(first) ?? first, ...others.map((p) => sent.get(p) ?? p)],
  });
  if (field(field(made, 'verification'), 'verified') !== true) {
    log('signed commits: this commit is not signed; GitHub signs only for an App or a workflow token');
  }
  return shaOf(made);
}

async function pushSigned(ws: Workspace, branch: string, api: Api, log: (msg: string) => void): Promise<void> {
  await ws.reseal?.();
  // Along first parents only: what a merge brought in came from GitHub.
  const list = await ws.git.raw(['rev-list', '--first-parent', '--reverse', 'HEAD', '--not', '--remotes=origin']);
  const commits = list.split('\n').filter(Boolean);
  const known = await ws.git.raw(['rev-parse', '-q', '--verify', `refs/remotes/origin/${branch}`]).then(Boolean, () => false);
  if (commits.length === 0 && known) return;

  const sent = new Map<string, string>();
  let head = (await ws.git.raw(['rev-parse', 'HEAD'])).trim();
  for (const commit of commits) {
    head = await sendCommit(ws, api, commit, sent, log);
    sent.set(commit, head);
  }
  // Neither can move a branch somebody else pushed to in the meantime.
  if (known) await api('PATCH /repos/{owner}/{repo}/git/refs/{ref}', { ref: `heads/${branch}`, sha: head, force: false });
  else await api('POST /repos/{owner}/{repo}/git/refs', { ref: `refs/heads/${branch}`, sha: head });

  try {
    await (ws.remote ?? ws.git).raw(['fetch', '--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
    await ws.git.raw(['reset', '--soft', head]);
  } catch (err) {
    log(`signed commits: pushed, but the checkout could not follow (${err instanceof Error ? err.message : 'unknown'})`);
  }
}

/** The same workspace operations, except that GitHub makes the commits it receives. */
export function signedWorkspace(octokit: OctokitLike, log: (msg: string) => void, base: WorkspacePort = realWorkspace): WorkspacePort {
  const repos = new WeakMap<Workspace, RepoRef>();
  return {
    ...base,
    clone: async (ref, token) => {
      const ws = await base.clone(ref, token);
      repos.set(ws, ref);
      return ws;
    },
    pushBranch: (ws, branch) => {
      const at = repos.get(ws);
      if (!at) throw new Error('this checkout was not made here');
      const api: Api = async (route, params) => (await octokit.request(route, { owner: at.owner, repo: at.repo, ...params })).data;
      return pushSigned(ws, branch, api, log);
    },
  };
}
