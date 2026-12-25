import { globToRegExp } from '../agent/tools/security.js';

/**
 * Whether a repository path matches any of the globs. As in `.gitignore`, a
 * pattern without a slash matches a file of that name in any directory.
 */
export function matchesPath(globs: readonly string[], file: string): boolean {
  const name = file.slice(file.lastIndexOf('/') + 1);
  return globs.some((g) => globToRegExp(g.replace(/^\.?\//, '')).test(g.includes('/') ? file : name));
}
