import { describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import yaml from 'js-yaml';
import { defaultConfig, mergeConfig } from '../../src/config.js';
import { CAPABILITIES, SETUP } from '../../web/src/components/navGroups.js';
import { SEARCH_INDEX, searchDocs } from '../../web/src/components/search/searchIndex.js';
import { NAV } from '../../web/src/dashboard/shell/nav.js';
import { TOC } from '../../web/src/sections/github/toc.js';
import { CAPABILITIES as RUNS } from '../../web/src/sections/landing/lib/capabilities.js';
import { POWERS } from '../../web/src/sections/landing/lib/powers.js';
import { VIEWS } from '../../web/src/sections/landing/lib/tour.js';

// The site's own packages are not installed where this suite runs, and no test here looks at an icon.
vi.mock('lucide-react', () => new Proxy({}, { has: (_t, name) => name !== 'then', get: (_t, name) => (name === 'then' ? undefined : () => null) }));

const GUIDE = new URL('../../web/src/sections/github/', import.meta.url);
const sections = readdirSync(GUIDE).filter((f) => f.endsWith('.tsx')).map((f) => readFileSync(new URL(f, GUIDE), 'utf8')).join('\n');
const anchors = new Set(TOC.map(([id]) => `/github#${id}`));

describe('what the landing page says can be switched on', () => {
  it.each(POWERS.flatMap((p) => (p.setting ? [[p.title, p.setting] as const] : [])))('%s: the setting shown does something', (_t, setting) => {
    const before = defaultConfig({});
    expect(mergeConfig(yaml.load(setting), before)).not.toEqual(before);
  });

  it('explains each of them in the guide', () => {
    expect(new Set(POWERS.map((p) => p.id)).size).toBe(POWERS.length);
    for (const p of POWERS) expect(anchors, p.id).toContain(p.to);
  });

  it('shows /steward at work', () => expect(RUNS.find((c) => c.id === 'steward')?.trigger).toContain('/steward'));
});

describe('the guide', () => {
  it('has a section for everything in its contents, once', () => {
    expect(new Set(TOC.map(([id]) => id)).size).toBe(TOC.length);
    for (const [id] of TOC) expect(sections.split(`id="${id}"`).length - 1, id).toBe(1);
  });

  it('is where the menus and the search lead', () => {
    const paths = [...[...CAPABILITIES, ...SETUP].flatMap((g) => g.items.map((i) => i.to)), ...SEARCH_INDEX.map((e) => e.path)];
    for (const path of paths) if (path.startsWith('/github')) expect(anchors, path).toContain(path);
  });

  it.each([['steward', 'steward'], ['mcp', 'mcp'], ['signed commits', 'approvals'], ['reproduce', 'proof'], ['dashboard', 'dashboard'], ['approve', 'approvals']])('is found by searching for %s', (typed, id) => {
    expect(searchDocs(typed)[0]?.path).toBe(`/github#${id}`);
  });
});

describe('the tour of the dashboard', () => {
  it('shows pages it has, by the names they have there', () => {
    const pages = new Set(NAV.map((n) => n.label));
    for (const v of VIEWS) expect(pages, v.label).toContain(v.label);
    expect(new Set(VIEWS.map((v) => v.label)).size).toBe(VIEWS.length);
  });

  it('describes each picture for those who cannot see it', () => {
    for (const v of VIEWS) {
      expect(v.image).toBeTruthy();
      expect(v.alt.length, v.label).toBeGreaterThan(30);
    }
  });
});
