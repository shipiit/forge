import type { OctokitLike } from '../../src/github/pr.js';

interface Answers {
  diff?: string;
  /** What GitHub refuses the diff with. */
  status?: number;
  files?: object[];
}

/** An Octokit that knows one pull request's diff and list of files. */
export function octokitWith({ diff, status, files }: Answers) {
  let listed = 0;
  const listFiles = async () => ({ data: [] });
  const octokit = {
    rest: { pulls: files ? { listFiles } : {} },
    request: async () => {
      if (status) throw Object.assign(new Error('refused'), { status });
      return { data: diff };
    },
    paginate: async () => {
      listed++;
      return files ?? [];
    },
  } as unknown as OctokitLike;
  return { octokit, listed: () => listed };
}
