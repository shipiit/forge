import { mkdtempSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, it, expect } from 'vitest';
import { beforeStart, placeManifest } from '../src/start.js';

describe('what forge start says first', () => {
  it('points to the page that creates the App when there is none', () => {
    const text = beforeStart({ PATH: '', OPENAI_API_KEY: 'made-up', LLM_PROVIDER: 'openai' });
    expect(text).toMatch(/http:\/\/localhost:3000/);
    expect(text).toMatch(/openai/);
  });
  it('uses the port it was given, and is brief once the App exists', () => {
    const text = beforeStart({ PATH: '', PORT: '4000', APP_ID: '1', PRIVATE_KEY: 'x', OPENAI_API_KEY: 'made-up', LLM_PROVIDER: 'openai' });
    expect(text).toMatch(/:4000/);
    expect(text).not.toMatch(/create/i);
    expect(text).not.toContain('made-up');
  });
  it('says what is missing when no model can answer, but does not stop: the scans need none', () => {
    expect(beforeStart({ PATH: '' })).toMatch(/ANTHROPIC_API_KEY[\s\S]*forge setup/);
  });
});

describe('the App settings that fill in the form on GitHub', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'forge-start-')); });

  it('are put where the page looks for them', async () => {
    await placeManifest(dir, {});
    expect(await fs.readFile(path.join(dir, 'app.yml'), 'utf8')).toBe(await fs.readFile('app.yml', 'utf8'));
  });
  it('are left alone when the folder has its own', async () => {
    await fs.writeFile(path.join(dir, 'app.yml'), 'name: Mine\n');
    await placeManifest(dir, {});
    expect(await fs.readFile(path.join(dir, 'app.yml'), 'utf8')).toBe('name: Mine\n');
  });
  it('are not needed once the App exists', async () => {
    await placeManifest(dir, { APP_ID: '1', PRIVATE_KEY: 'x' });
    expect(await fs.readdir(dir)).toEqual([]);
  });
  it('says which organization will own the App', () => {
    expect(beforeStart({ PATH: '', GH_ORG: 'acme' })).toMatch(/for acme/);
    expect(beforeStart({ PATH: '' })).toMatch(/forge start --org <name>/);
  });
});
