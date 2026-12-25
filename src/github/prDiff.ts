import type { OctokitLike } from './pr.js';

/** A file of a pull request, as GitHub lists it. */
export interface ChangedFile {
  filename: string;
  previous_filename?: string;
  status?: string;
  changes?: number;
  sha?: string | null;
  /** Absent for a binary file, and for changes GitHub finds too long to list. */
  patch?: string;
}

interface At {
  owner: string;
  repo: string;
  pullNumber: number;
}

/** GitHub lists no more files than this, and does not say that it stopped. */
const MOST_FILES = 3000;

const isTooLarge = (err: unknown): boolean => typeof err === 'object' && err !== null && 'status' in err && err.status === 406;
const isLeftOut = (f: ChangedFile): boolean => f.patch === undefined && (f.changes ?? 0) > 0;

function section(f: ChangedFile): string {
  const before = f.previous_filename ?? f.filename;
  const head = `diff --git a/${before} b/${f.filename}\n`;
  if (f.patch === undefined && !isLeftOut(f)) return head;
  const from = f.status === 'added' ? '/dev/null' : `a/${before}`;
  const to = f.status === 'removed' ? '/dev/null' : `b/${f.filename}`;
  // The blob's id is there so that a later push to this file reads as a change.
  const body = f.patch ?? `(${f.changes} changed lines, too many for GitHub to show: read the file. Blob ${f.sha ?? 'unknown'})`;
  return `${head}--- ${from}\n+++ ${to}\n${body}\n`;
}

/**
 * A pull request's unified diff. GitHub refuses one of more than 300 files or
 * 20,000 lines, and then it is put together from the list of changed files.
 */
export async function fetchPrDiff(octokit: OctokitLike, { owner, repo, pullNumber }: At): Promise<string> {
  const at = { owner, repo, pull_number: pullNumber };
  try {
    const { data } = await octokit.request('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
      ...at,
      headers: { accept: 'application/vnd.github.v3.diff' },
    });
    return String(data);
  } catch (err) {
    const list = octokit.rest.pulls.listFiles;
    if (!isTooLarge(err) || !list || !octokit.paginate) throw err;
    const files = await octokit.paginate<ChangedFile>(list, { ...at, per_page: 100 });
    if (files.length === 0) throw err;
    if (files.length >= MOST_FILES) throw new Error('this pull request changes 3,000 files or more, and GitHub lists no more than that');
    return files.map(section).join('');
  }
}
