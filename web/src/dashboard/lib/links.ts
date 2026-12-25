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
