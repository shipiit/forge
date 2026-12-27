import { readInside } from '../agent/tools/jail.js';
import { isAffected, isLockfile, parseLockfile, type Dep, type Ecosystem } from '../scan/deps/index.js';

const ECOSYSTEMS: Readonly<Record<string, Ecosystem>> = { npm: 'npm', pip: 'PyPI', rust: 'crates.io' };

function get(value: unknown, ...keys: string[]): unknown {
  let v = value;
  for (const key of keys) v = typeof v === 'object' && v !== null ? Reflect.get(v, key) : undefined;
  return v;
}
function at(value: unknown, ...keys: string[]): string | undefined {
  const v = get(value, ...keys);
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
  const [all, one] = [plainName(ecosystem, text), plainName(ecosystem, name)];
  for (let i = all.indexOf(one); i >= 0; i = all.indexOf(one, i + 1)) {
    if (!/[\w.-]/.test(all.charAt(i - 1)) && !/[\w.-]/.test(all.charAt(i + one.length))) return true;
  }
  return false;
}

/** Whether a requirements file has the package on a line that is not one of these, which leaves its version open. */
function isOpenElsewhere(text: string, name: string, pinned: readonly Dep[]): boolean {
  const lines = new Set(pinned.map((d) => d.line));
  return text.split('\n').some((line, i) => {
    const listed = /^\s*([A-Za-z0-9][\w.-]*)/.exec(line)?.[1];
    return listed !== undefined && !lines.has(i + 1) && plainName('PyPI', listed) === plainName('PyPI', name);
  });
}

/** The alert has the one range the default branch is in, and its advisory one for each release line. */
function rangesOf(alert: unknown, name: string): Array<string | undefined> {
  const listed = get(alert, 'security_advisory', 'vulnerabilities');
  const ecosystem = at(alert, 'dependency', 'package', 'ecosystem');
  const same = Array.isArray(listed) ? listed.filter((v: unknown) => at(v, 'package', 'name') === name && at(v, 'package', 'ecosystem') === ecosystem) : [];
  return [get(alert, 'security_vulnerability'), ...same].map((v) => at(v, 'vulnerable_version_range'));
}

interface Lockfile {
  file: string;
  text: string;
  deps: Dep[];
}

function isFixed(alert: unknown, { file, text, deps }: Lockfile): boolean {
  const ecosystem = ECOSYSTEMS[at(alert, 'dependency', 'package', 'ecosystem') ?? ''];
  const name = at(alert, 'dependency', 'package', 'name');
  if (!ecosystem || !name || deps.length === 0) return false;
  const installed = deps.filter((d) => d.ecosystem === ecosystem && (plainName(ecosystem, d.name) === plainName(ecosystem, name) || sourceName(d) === name));
  // Not in the list may also mean that it has no version there, or is written in a way the parser does not know.
  if (installed.length === 0) return !names(text, ecosystem, name);
  if (file.endsWith('.txt') && isOpenElsewhere(text, name, installed)) return false;
  return rangesOf(alert, name).every((range) => range !== undefined && installed.every((d) => isAffected(ecosystem, d.version, range) === false));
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
      lockfile = { file, text, deps: parseLockfile(file, text) };
      locked.set(file, lockfile);
    }
    if (isFixed(alert, lockfile)) fixed += 1;
    else left.push(alert);
  }
  if (fixed) log(`${fixed} Dependabot alert(s) are fixed by this pull request`);
  return left;
}
