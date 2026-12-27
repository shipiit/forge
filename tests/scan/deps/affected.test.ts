import { describe, expect, it } from 'vitest';
import { isAffected } from '../../../src/scan/deps/index.js';

describe('whether a version is in an advisory\'s range', () => {
  it.each([
    ['4.17.20', '< 4.17.21', true],
    ['4.17.21', '< 4.17.21', false],
    ['4.17.9', '< 4.17.21', true],
    ['7.6.5', '<= 7.6.5', true],
    ['7.6.6', '<= 7.6.5', false],
    ['7.18.5', '>= 7.0.0, < 7.18.5', false],
    ['7.18.4', '>= 7.0.0, < 7.18.5', true],
    ['6.9.9', '>= 7.0.0, < 7.18.5', false],
    ['1.2.3', '= 1.2.3', true],
    ['1.2.4', '= 1.2.3', false],
    ['1.0.0', '> 1.0.0', false],
    ['1.0', '>= 1.0.0', true],
    ['1.0.0+build.7', '<= 1.0.0', true],
    ['20240102', '< 20240103', true],
  ])('%s in "%s": %s', (version, range, is) => expect(isAffected('npm', version, range)).toBe(is));

  it.each([
    // What npm's own `satisfies` gets wrong for this: it leaves pre-releases out of ranges.
    ['7.1.0-beta.1', '>= 7.0.0, < 7.1.0', true],
    ['7.0.0-rc.1', '>= 7.0.0, < 7.1.0', false],
    ['4.0.0-rc.0', '>= 4.0.0-rc.0, < 6.1.6', true],
    ['4.0.0-beta.9', '>= 4.0.0-rc.0, < 6.1.6', false],
    ['2.1.0-beta.10', '>= 2.1.0-beta.7, < 4.1.12', true],
    ['2.1.0-beta', '>= 2.1.0-beta.7, < 4.1.12', false],
    ['1.0.0-1', '< 1.0.0-alpha', true],
  ])('puts pre-release %s in order for "%s": %s', (version, range, is) => expect(isAffected('npm', version, range)).toBe(is));

  it.each([
    ['npm', 'git+ssh://git@github.com/o/r.git#abc', '< 2.0.0'],
    ['npm', '1.0.0', ''],
    ['npm', '1.0.0', '~> 1.0'],
    ['npm', '1.0.0', '>= 0.1.0, someday'],
    ['npm', '1.0.0', '< x'],
    // Python writes these in its own way: `1.0-1` comes after `1.0`, and `1.0rc1` before it.
    ['PyPI', '1.0-1', '>= 1.0'],
    ['PyPI', '1.0rc1', '< 1.0'],
    ['PyPI', '1.0', '< 2.0b1'],
  ] as const)('does not guess for %s %s and "%s"', (ecosystem, version, range) => expect(isAffected(ecosystem, version, range)).toBeUndefined());

  it('compares plain Python versions', () => {
    expect(isAffected('PyPI', '2.31.0', '< 2.32.0')).toBe(true);
    expect(isAffected('PyPI', '2.32', '< 2.32.0')).toBe(false);
    expect(isAffected('PyPI', '2.3.0+cu118', '<= 2.3.0')).toBe(true);
  });
});
