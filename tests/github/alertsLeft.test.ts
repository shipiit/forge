import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alertsLeft } from '../../src/github/alertsLeft.js';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-alerts-'));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const alert = (over: { file?: string; ecosystem?: string; name?: string; range?: unknown } = {}) => ({
  dependency: { manifest_path: over.file ?? 'package-lock.json', package: { ecosystem: over.ecosystem ?? 'npm', name: over.name ?? 'ws' } },
  security_vulnerability: { vulnerable_version_range: 'range' in over ? over.range : '>= 8.0.0, < 8.23.0' },
});
const lock = (at: Record<string, string>) =>
  JSON.stringify({ lockfileVersion: 3, packages: { '': {}, ...Object.fromEntries(Object.entries(at).map(([p, version]) => [`node_modules/${p}`, { version }])) } });

async function left(files: Record<string, string>, a: unknown, touched = Object.keys(files), log = vi.fn()) {
  for (const [f, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, f)), { recursive: true });
    await fs.writeFile(path.join(dir, f), text);
  }
  return (await alertsLeft(dir, new Set(touched), [a], log)).length === 1;
}

describe('the alerts a pull request leaves open', () => {
  it('keeps one while the version in it is still vulnerable', async () => expect(await left({ 'package-lock.json': lock({ ws: '8.22.0' }) }, alert())).toBe(true));
  it('drops one the pull request fixes, and says so in the log', async () => {
    const log = vi.fn();
    expect(await left({ 'package-lock.json': lock({ ws: '8.23.0' }) }, alert(), undefined, log)).toBe(false);
    expect(log).toHaveBeenCalledWith('1 Dependabot alert(s) are fixed by this pull request');
  });
  it('drops one for a package the pull request removes', async () => expect(await left({ 'package-lock.json': lock({ other: '1.0.0' }) }, alert())).toBe(false));
  it('keeps one while any copy is still vulnerable', async () =>
    expect(await left({ 'package-lock.json': lock({ ws: '8.23.0', 'jsdom/node_modules/ws': '8.1.0' }) }, alert())).toBe(true));
  it('leaves out alerts on files the pull request does not touch', async () => expect(await left({ 'package-lock.json': lock({ ws: '8.1.0' }) }, alert(), ['a.js'])).toBe(false));
  it('looks in the lockfile the alert is about', async () => {
    const files = { 'package-lock.json': lock({ ws: '8.23.0' }), 'web/package-lock.json': lock({ ws: '8.1.0' }) };
    expect(await left(files, alert({ file: 'web/package-lock.json' }))).toBe(true);
    expect(await left(files, alert())).toBe(false);
  });
});

describe('a package counts as removed once nothing names it', () => {
  it('and one with a longer name does not name it', async () => expect(await left({ 'package-lock.json': lock({ 'ws-client': '1.0.0', news: '1.0.0', 'ws.js': '1.0.0' }) }, alert())).toBe(false));
  it('and that holds for a list of requirements too', async () =>
    expect(await left({ 'requirements.txt': 'flask==3.0.0\nrequests-mock>=1\n' }, alert({ file: 'requirements.txt', ecosystem: 'pip', name: 'requests', range: '< 2.32.0' }))).toBe(false));
  it('and a name is taken as it is written', async () => expect(await left({ 'package-lock.json': lock({ wxs: '1.0.0' }) }, alert({ name: 'w.s' }))).toBe(false));
});

describe('an advisory with a range for each release line', () => {
  const range = (vulnerable_version_range: unknown, name = 'ws', ecosystem = 'npm') => ({ package: { ecosystem, name }, vulnerable_version_range });
  // The alert itself has only the range that the default branch is in.
  const about = (...more: unknown[]) => ({ ...alert({ range: '>= 7.0.0, < 7.5.10' }), security_advisory: { vulnerabilities: [range('>= 7.0.0, < 7.5.10'), ...more] } });
  it.each<[string, string, unknown[], boolean]>([
    ['stays when the new version is in another one', '8.1.0', [range('>= 8.0.0, < 8.17.1')], true],
    ['is fixed outside all of them', '8.17.1', [range('>= 8.0.0, < 8.17.1')], false],
    ['stays when one of them cannot be read', '8.17.1', [range(null)], true],
    ['is not about another package it lists', '8.1.0', [range('< 9.0.0', 'other'), range('< 9.0.0', 'ws', 'pip')], false],
  ])('%s', async (_, version, more, stays) => expect(await left({ 'package-lock.json': lock({ ws: version }) }, about(...more))).toBe(stays));
});

describe('an alert stays when it is not certain', () => {
  it.each<[string, Record<string, string>, unknown, string[]?]>([
    ['the lockfile was deleted', {}, alert(), ['package-lock.json']],
    ['the lockfile cannot be read', { 'package-lock.json': '<<<<<<< HEAD' }, alert()],
    ['the lockfile lists nothing', { 'package-lock.json': lock({}) }, alert()],
    ['the file is a manifest and holds ranges', { 'package.json': '{"dependencies":{"ws":"^8.23.0"}}' }, alert({ file: 'package.json' })],
    ['the version is not a number', { 'package-lock.json': lock({ ws: 'git+ssh://x' }) }, alert()],
    ['the alert has no range', { 'package-lock.json': lock({ ws: '8.23.0' }) }, alert({ range: undefined })],
    ['the ecosystem is another one', { 'package-lock.json': lock({ other: '1.0.0' }) }, alert({ ecosystem: 'maven' })],
    ['requirements leave the version open', { 'requirements.txt': 'flask==3.0.0\nrequests>=2\n' }, alert({ file: 'requirements.txt', ecosystem: 'pip', name: 'requests', range: '< 2.32.0' })],
    ['requirements pin a version for one Python and not for another', { 'requirements.txt': 'requests==2.32.0; python_version >= "3.8"\nRequests>=2; python_version < "3.8"\n' }, alert({ file: 'requirements.txt', ecosystem: 'pip', name: 'requests', range: '< 2.32.0' })],
    ['a Pipfile.lock entry has no version', { 'Pipfile.lock': '{"default":{"flask":{"version":"==3.0.0"},"Requests":{"git":"https://example.com/r.git","ref":"abc"}}}' }, alert({ file: 'Pipfile.lock', ecosystem: 'pip', name: 'requests', range: '< 2.32.0' })],
    ['the lockfile names it in a way that is not understood', { 'pnpm-lock.yaml': 'packages:\n\n  /a/1.0.0:\n    resolution: {integrity: x}\n\n  registry.example.com/ws/8.1.0:\n    resolution: {integrity: x}\n' }, alert({ file: 'pnpm-lock.yaml' })],
  ])('%s', async (_, files, a, touched) => expect(await left(files, a, touched)).toBe(true));
});

describe('a package installed under another name', () => {
  const about = alert({ file: 'yarn.lock', name: '@acme/width', range: '< 4.2.0' });
  const classic = (key: string, version: string, tarball = '@acme/width/-/width') => `"${key}":\n  version "${version}"\n  resolved "https://registry.yarnpkg.com/${tarball}-${version}.tgz#abc"\n\n`;
  const berry = (key: string, version: string) => `"${key}":\n  version: ${version}\n  resolution: "@acme/width@npm:${version}"\n\n`;
  const fixed = classic('@acme/width@^4.2.0', '4.2.0');
  it.each<[string, string, boolean]>([
    ['is found next to a fixed copy', fixed + classic('width-cjs@npm:@acme/width@^4.0.0', '4.1.0'), true],
    ['is found when it is the only copy', classic('width-cjs@npm:@acme/width@^4.0.0', '4.1.0'), true],
    ['is found where the address writes the slash as %2f', classic('width-cjs@npm:@acme/width@^4.0.0', '4.1.0', '@acme%2fwidth/-/width'), true],
    ['is found in a newer Yarn lockfile', berry('width-cjs@npm:@acme/width@^4.0.0', '4.1.0'), true],
    ['is fixed when that copy is', fixed + classic('width-cjs@npm:@acme/width@^4.0.0', '4.2.1'), false],
    ['is not taken for another package', fixed + classic('width@^1.0.0', '1.0.0', 'width/-/width'), false],
  ])('%s', async (_, text, stays) => expect(await left({ 'yarn.lock': text }, about)).toBe(stays));
  it('is read off the address by its last parts only', async () => {
    const at = (resolved: string) => ({ 'package-lock.json': JSON.stringify({ lockfileVersion: 1, dependencies: { ws: { version: '8.23.0' }, other: { version: '8.1.0', resolved } } }) });
    expect(await left(at('https://user@host/ws/-/ws-8.1.0.tgz'), alert())).toBe(true);
    expect(await left(at('https://host/ws/-/deeper/ws-8.1.0.tgz'), alert())).toBe(false);
  });
  it('does not take long over an address that was made long', async () => {
    const text = JSON.stringify({ lockfileVersion: 1, dependencies: { other: { version: '1.0.0', resolved: 'a'.repeat(100_000) } } });
    const started = performance.now();
    await left({ 'package-lock.json': text }, alert());
    expect(performance.now() - started).toBeLessThan(1000);
  });
  it('stays when an old npm lockfile gives its version as a name', async () => {
    const text = JSON.stringify({ lockfileVersion: 1, dependencies: { 'ws-old': { version: 'npm:ws@8.1.0', resolved: 'https://registry.npmjs.org/ws/-/ws-8.1.0.tgz' } } });
    expect(await left({ 'package-lock.json': text }, alert())).toBe(true);
  });
});

describe('older pnpm lockfiles', () => {
  const about = (name: string) => alert({ file: 'pnpm-lock.yaml', name, range: '< 17.0.2' });
  const pnpm = (...keys: string[]) => `lockfileVersion: 5.4\npackages:\n${keys.map((k) => `\n  ${k}:\n    resolution: {integrity: sha512-x}\n`).join('')}`;
  it.each<[string, string, string, boolean]>([
    ['with a peer', '/react-dom/17.0.1_react@17.0.1', 'react-dom', true],
    ['with a peer that has a scope', '/@acme/dom/17.0.1_@acme+react@17.0.1', '@acme/dom', true],
    ['with a hash for its peers', '/react-dom/17.0.1_abc123', 'react-dom', true],
    ['that is fixed', '/react-dom/17.0.2_react@17.0.1', 'react-dom', false],
    ['from another registry, next to a fixed copy', "/ws/18.0.0:\n    resolution: {integrity: x}\n\n  registry.example.com/ws/8.1.0:\n    name: ws\n    version: 8.1.0", 'ws', true],
  ])('a package %s', async (_, key, name, stays) => expect(await left({ 'pnpm-lock.yaml': pnpm(key) }, about(name))).toBe(stays));
});

it('never reads a file outside the checkout, whatever the alert calls it', async () => {
  const outside = path.join(path.dirname(dir), `${path.basename(dir)}-out`);
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'package-lock.json'), lock({ ws: '8.23.0' }));
  // If it were read, the alert would count as fixed and be gone.
  for (const file of [`../${path.basename(outside)}/package-lock.json`, path.join(outside, 'package-lock.json')]) expect(await left({}, alert({ file }), [file])).toBe(true);
  await fs.symlink(outside, path.join(dir, 'linked'));
  expect(await left({}, alert({ file: 'linked/package-lock.json' }), ['linked/package-lock.json'])).toBe(true);
  await fs.rm(outside, { recursive: true });
});

describe('other languages', () => {
  const poetry = (name: string, version: string) => `[[package]]\nname = "${name}"\nversion = "${version}"\n`;
  it.each([['2.0.1', false], ['1.9.0', true]])('Python, whichever way the name is written: %s stays %s', async (version, stays) =>
    expect(await left({ 'poetry.lock': poetry('Typing_Extensions', version) }, alert({ file: 'poetry.lock', ecosystem: 'pip', name: 'typing-extensions', range: '< 2.0.0' }))).toBe(stays));
  it.each([['2.0.1', false], ['1.9.0', true]])('Rust: %s stays %s', async (version, stays) =>
    expect(await left({ 'Cargo.lock': poetry('time', version) }, alert({ file: 'Cargo.lock', ecosystem: 'rust', name: 'time', range: '< 2.0.0' }))).toBe(stays));
  it('a pinned requirement that was moved', async () =>
    expect(await left({ 'requirements.txt': 'requests==2.32.0\n    # via requests\n' }, alert({ file: 'requirements.txt', ecosystem: 'pip', name: 'requests', range: '< 2.32.0' }))).toBe(false));
});
