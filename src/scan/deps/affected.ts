import type { Ecosystem } from './lockfiles.js';

/** Dotted numbers, then semver's pre-release. Build metadata does not take part in the order. */
const VERSION = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const TERM = /^(<=|>=|<|>|=)\s*(\S+)$/;

interface Version {
  numbers: number[];
  pre: string[];
}

function parse(ecosystem: Ecosystem, text: string): Version | undefined {
  const [, numbers, pre] = VERSION.exec(text) ?? [];
  // In Python `1.0-1` comes after `1.0`, where in semver it comes before.
  if (!numbers || (pre && ecosystem === 'PyPI')) return undefined;
  return { numbers: numbers.split('.').map(Number), pre: pre ? pre.split('.') : [] };
}

function comparePre(a: string[], b: string[]): number {
  if (!a.length || !b.length) return b.length - a.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const [x, y] = [a[i], b[i]];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    if (x === y) continue;
    const [isXNumber, isYNumber] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (isXNumber && isYNumber) return Number(x) - Number(y);
    if (isXNumber !== isYNumber) return isXNumber ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

function compare(a: Version, b: Version): number {
  for (let i = 0; i < Math.max(a.numbers.length, b.numbers.length); i++) {
    const difference = (a.numbers[i] ?? 0) - (b.numbers[i] ?? 0);
    if (difference) return difference;
  }
  return comparePre(a.pre, b.pre);
}

/**
 * Whether a version is inside an advisory's range, such as `>= 7.0.0, < 7.18.5`.
 * Undefined when the version or the range is written in a way this cannot order.
 *
 * A pre-release is ordered like any other version. npm's `satisfies` leaves
 * them out of ranges, which would call `7.1.0-beta` safe from `< 7.1.0`.
 */
export function isAffected(ecosystem: Ecosystem, version: string, range: string): boolean | undefined {
  const installed = parse(ecosystem, version);
  if (!installed) return undefined;
  let isInside = true;
  for (const term of range.split(',')) {
    const [, op, text] = TERM.exec(term.trim()) ?? [];
    const bound = text ? parse(ecosystem, text) : undefined;
    if (!bound) return undefined;
    const order = compare(installed, bound);
    const holds = (order === 0 && op !== '<' && op !== '>') || (order < 0 && op?.startsWith('<')) || (order > 0 && op?.startsWith('>'));
    isInside &&= holds === true;
  }
  return isInside;
}
