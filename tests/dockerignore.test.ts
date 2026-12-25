import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';

it('keeps private keys and env files out of the image', () => {
  const ignored = readFileSync(new URL('../.dockerignore', import.meta.url), 'utf8').split('\n');
  for (const p of ['**/*.pem', '**/*.key', '**/.env', '**/.env.*']) expect(ignored).toContain(p);
});
