/** An address from the database, if it is one a click may follow. A run stores what it was told. */
export function safeUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).protocol === 'https:' ? url : undefined;
  } catch {
    return undefined;
  }
}

interface Place {
  owner: string;
  repo: string;
  file: string;
  line: number | null;
  start_line: number | null;
  result_url: string | null;
}

/** The file on GitHub, or on the Enterprise host the run reported to. */
export function fileUrl(at: Place): string {
  const host = safeUrl(at.result_url) ? new URL(at.result_url ?? '').origin : 'https://github.com';
  const file = at.file.split('/').map(encodeURIComponent).join('/');
  const lines = at.line ? (at.start_line && at.start_line !== at.line ? `#L${at.start_line}-L${at.line}` : `#L${at.line}`) : '';
  return `${host}/${encodeURIComponent(at.owner)}/${encodeURIComponent(at.repo)}/blob/HEAD/${file}${lines}`;
}

interface Target {
  host: string;
  owner: string;
  repo: string;
  pr_number: number | null;
  issue_number: number | null;
}

/** The pull request or issue a run worked on. A run on somebody's own machine has no host to open. */
export function targetUrl(at: Target): string | undefined {
  const number = at.pr_number ?? at.issue_number;
  if (!number || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(at.host)) return undefined;
  return `https://${at.host}/${encodeURIComponent(at.owner)}/${encodeURIComponent(at.repo)}/${at.pr_number ? 'pull' : 'issues'}/${number}`;
}
