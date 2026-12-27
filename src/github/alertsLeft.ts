import { readInside } from '../agent/tools/jail.js';
import { isAffected, isLockfile, parseLockfile, type Dep, type Ecosystem } from '../scan/deps/index.js';

const ECOSYSTEMS: Readonly<Record<string, Ecosystem>> = { npm: 'npm', pip: 'PyPI', rust: 'crates.io' };

function at(value: unknown, ...keys: string[]): string | undefined {
  let v = value;
  for (const key of keys) v = typeof v === 'object' && v !== null ? Reflect.get(v, key) : undefined;
  return typeof v === 'string' && v ? v : undefined;
}

/** Outside npm, `Typing_Extensions` and `typing-extensions` are one package. */
const plainName = (ecosystem: Ecosystem, name: string): string => (ecosystem === 'npm' ? name : name.toLowerCase().replace(/[-_.]+/g, '-'));

/** An alias is listed under its own name, and then only its address or resolution says which package it is. */
function sourceName(d: Dep): string | undefined {
  const from = d.resolved?.replace(/%2f/i, '/') ?? '';
  // Split and not matched: the address comes from the pull request, and a pattern without a fixed start is slow on a very long one.
  const end = from.lastIndexOf('/-/');
  if (end < 0 || from.includes('/', end + 3)) return /^(@?[^@]+)@npm:/.exec(from)?.[1];
  const [scope = '', name] = from.slice(0, end).split('/').slice(-2);
  return name && scope.startsWith('@') ? `${scope}/${name}` : (name ?? scope);
}

/** Whether a lockfile has this name anywhere, not counting longer names it is a part of. */
function names(text: string, ecosystem: Ecosystem, name: string): boolean {
  const literal = plainName(ecosystem, name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\w.-])${literal}(?![\\w.-])`).test(plainName(ecosystem, text));
}

interface Lockfile {
  text: string;
  deps: Dep[];
}

function isFixed(alert: unknown, { text, deps }: Lockfile): boolean {
  const ecosystem = ECOSYSTEMS[at(alert, 'dependency', 'package', 'ecosystem') ?? ''];
  const name = at(alert, 'dependency', 'package', 'name');
  const range = at(alert, 'security_vulnerability', 'vulnerable_version_range');
  if (!ecosystem || !name || !range || deps.length === 0) return false;
  const installed = deps.filter((d) => d.ecosystem === ecosystem && (plainName(ecosystem, d.name) === plainName(ecosystem, name) || sourceName(d) === name));
  // Not in the list may also mean that it has no version there, or is written in a way the parser does not know.
  if (installed.length === 0) return !names(text, ecosystem, name);
  return installed.every((d) => isAffected(ecosystem, d.version, range) === false);
}

/**
 * The alerts on files a pull request touches that it does not fix itself.
 *
 * GitHub's alerts describe the default branch, so one stays open until the pull
 * request that fixes it is merged. This looks at the lockfile in the pull
 * request instead, and drops an alert only when no installed copy is in its
 * range. In doubt it stays: repeating a fixed one is better than hiding a real one.
 */
export async function alertsLeft(dir: string, touched: ReadonlySet<string>, alerts: readonly unknown[], log: (msg: string) => void): Promise<unknown[]> {
  const locked = new Map<string, Lockfile>();
  const left: unknown[] = [];
  let fixed = 0;
  for (const alert of alerts) {
    const file = at(alert, 'dependency', 'manifest_path');
    if (!file || !touched.has(file)) continue;
    let lockfile = locked.get(file);
    if (!lockfile) {
      const text = isLockfile(file) ? ((await readInside(dir, file)) ?? '') : '';
      lockfile = { text, deps: parseLockfile(file, text) };
      locked.set(file, lockfile);
    }
    if (isFixed(alert, lockfile)) fixed += 1;
    else left.push(alert);
  }
  if (fixed) log(`${fixed} Dependabot alert(s) are fixed by this pull request`);
  return left;
}
