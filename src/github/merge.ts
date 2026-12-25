import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { resolveInside } from '../agent/tools/jail.js';
import { holdsCredential, redactSecrets } from '../util/resilience.js';
import { isSafeRef, type Workspace } from './workspace.js';

/** Clones are shallow, so the commit two branches share may not be there yet. */
const DEEPEN = [200, 1000, 5000];

export interface Merge {
  /** Nothing to merge: the branch already has everything on the base. */
  upToDate: boolean;
  /** Files git could not merge by itself. */
  conflicts: string[];
  /**
   * The conflicts git cannot write into the file, such as a binary file or one
   * that a side deleted, with a fingerprint of what it left there instead.
   */
  unmarked: ReadonlyMap<string, string>;
}

const MARKER = /^(<{7}|>{7}|\|{7})( |$)/m;

/** What is at a path now. Empty when there is no file, which is also something git can leave. */
async function look(ws: Workspace, file: string): Promise<{ print: string; marked: boolean }> {
  const bytes = await resolveInside(ws.dir, file).then((p) => fs.readFile(p)).catch(() => undefined);
  if (!bytes) return { print: '', marked: false };
  return { print: createHash('sha256').update(bytes).digest('hex'), marked: MARKER.test(bytes.toString('utf8')) };
}

async function sharesHistory(ws: Workspace, base: string): Promise<boolean> {
  return Boolean((await ws.git.raw(['merge-base', 'HEAD', base]).catch(() => '')).trim());
}

/** Merge the base branch into the checkout, stopping before the commit. */
export async function mergeBase(ws: Workspace, base: string): Promise<Merge> {
  if (!isSafeRef(base)) throw new Error(`not a branch name: ${base}`);
  await ws.reseal?.();
  const remote = ws.remote ?? ws.git;
  const head = (await ws.git.revparse(['--abbrev-ref', 'HEAD'])).trim();
  const theirs = `refs/remotes/origin/${base}`;
  const refs = [`+refs/heads/${base}:${theirs}`, `+refs/heads/${head}:refs/remotes/origin/${head}`];
  await remote.raw(['fetch', '--no-tags', '--depth', '50', 'origin', ...refs]);
  for (const depth of DEEPEN) {
    if (await sharesHistory(ws, theirs)) break;
    await remote.raw(['fetch', '--no-tags', `--deepen=${depth}`, 'origin', ...refs]);
  }
  if (!(await sharesHistory(ws, theirs))) throw new Error(`no common history with ${base} was found`);

  // Git reports conflicts by exiting 1, which is an answer here and not a failure.
  await ws.git.raw(['merge', '--no-commit', '--no-ff', theirs]).catch(() => '');
  const merging = await ws.git.raw(['rev-parse', '-q', '--verify', 'MERGE_HEAD']).catch(() => '');
  if (!merging.trim()) {
    const missing = (await ws.git.raw(['rev-list', '--count', `HEAD..${theirs}`])).trim();
    if (missing !== '0') throw new Error(`git could not start merging ${base}`);
    return { upToDate: true, conflicts: [], unmarked: new Map() };
  }
  const unmerged = await ws.git.raw(['diff', '--name-only', '--diff-filter=U', '-z']);
  const conflicts = unmerged.split('\0').filter(Boolean);
  const unmarked = new Map<string, string>();
  for (const file of conflicts) {
    const { print, marked } = await look(ws, file);
    if (!marked) unmarked.set(file, print);
  }
  return { upToDate: false, conflicts, unmarked };
}

/** The conflicts nobody resolved: a marker is left, or the file is exactly as git left it. */
export async function stillConflicted(ws: Workspace, merge: Merge): Promise<string[]> {
  const left: string[] = [];
  for (const file of merge.conflicts) {
    const { print, marked } = await look(ws, file);
    if (marked || merge.unmarked.get(file) === print) left.push(file);
  }
  return left;
}

/** Commit the merge, even when it was resolved to exactly what the branch already had. */
export async function commitMerge(ws: Workspace, message: string): Promise<void> {
  await ws.reseal?.();
  await ws.git.add('-A');
  if (holdsCredential(await ws.git.diff(['--cached', '--no-ext-diff', '--no-textconv']))) {
    throw new Error('refusing to commit: the change contains a credential Forge holds');
  }
  await ws.git.raw(['commit', '-m', redactSecrets(message)]);
}
