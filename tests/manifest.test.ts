import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { EVENTS } from '../src/app.js';

interface Manifest {
  default_events: string[];
  default_permissions: Record<string, string>;
}

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const manifest = yaml.load(read('app.yml')) as Manifest;

describe('the App that forge start creates', () => {
  it('hears every event Forge acts on, and no other', () => {
    expect([...manifest.default_events].sort()).toEqual([...EVENTS].sort());
  });

  it('may post its checks', () => {
    expect(manifest.default_permissions.checks).toBe('write');
  });

  it('is what the website shows', () => {
    const shown = /app\.yml — pre-fills the App registration" lang="yaml" code=\{`([\s\S]*?)`\}/.exec(read('web/src/components/AppInstall.tsx'))?.[1] ?? '';
    const { default_events, default_permissions } = manifest;
    expect(yaml.load(shown)).toEqual({ default_events, default_permissions });
  });
});
