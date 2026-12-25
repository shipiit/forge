/** Where the agent serves this page, from what it stamped into it. Unstamped means the root. */
export function basePath(stamped: string | null | undefined): string {
  return !stamped || stamped.includes('__FORGE_BASE__') ? '' : stamped.replace(/\/+$/, '');
}

/** The token in the link `forge dashboard` prints. It is behind the `#` because a browser never sends that part. */
export function tokenFromHash(hash: string): string | undefined {
  return new URLSearchParams(hash.replace(/^#/, '')).get('token') || undefined;
}
