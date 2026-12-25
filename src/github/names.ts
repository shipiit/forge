/** Branch and account names from settings, checked before they are used. */

export const DEFAULT_BRANCH_PREFIX = 'forge/';

const isRef = (v: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(v) && !/\.\.|\/\/|\.lock(?:\/|$)/.test(v) && !v.startsWith('refs/');

/** A branch to start from and to open pull requests against. */
export function parseBranch(raw: unknown): string | undefined {
  const name = typeof raw === 'string' ? raw.trim() : '';
  return isRef(name) && !/[/.]$/.test(name) ? name : undefined;
}

/**
 * How the branches Forge makes begin. It pushes fixes to any branch that begins
 * this way, so it has to end in a separator: `f` would cover everybody's `feature/…`.
 */
export function parseBranchPrefix(raw: unknown): string | undefined {
  const prefix = typeof raw === 'string' ? raw.trim() : '';
  return prefix.length > 2 && prefix.length <= 40 && isRef(prefix) && /[/-]$/.test(prefix) ? prefix : undefined;
}

const bare = (login: string): string => login.trim().replace(/^@/, '').replace(/\[bot\]$/i, '').toLowerCase();

/** Whether `login` is one of these names, with or without `@` and `[bot]`. Never a pattern. */
export function isNamed(login: string | null | undefined, names: readonly string[]): boolean {
  return Boolean(login) && names.some((n) => bare(n) !== '' && bare(n) === bare(login ?? ''));
}

/** Names from a YAML list, or from one comma-separated string. */
export function parseNames(raw: unknown): string[] | undefined {
  const list: unknown[] | undefined = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : undefined;
  return list?.flatMap((n) => (typeof n === 'string' && n.trim() ? [n.trim()] : []));
}
