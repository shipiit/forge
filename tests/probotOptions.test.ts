import { generateKeyPairSync } from 'node:crypto';
import { Probot } from 'probot';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { scopedToken } from '../src/github/execute.js';
import { probotEnv, probotOptions } from '../src/probotOptions.js';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Every URL a real Probot asks for while acting as an installation. */
async function urlsAskedFor(baseUrl: string): Promise<string[]> {
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url);
    const body = url.endsWith('/access_tokens') ? { token: 'ghs_x', expires_at: '2099-01-01T00:00:00Z', permissions: {} } : { id: 1 };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const probot = new Probot({ appId: 1, privateKey, baseUrl, logLevel: 'fatal', Octokit: probotOptions().Octokit });
  probot.on('push', async (context) => {
    await context.octokit.request('GET /repos/{owner}/{repo}', { owner: 'o', repo: 'r' });
    await scopedToken((o) => probot.state.octokit.auth({ ...o, installationId: 9 }), 'r', false, () => {});
  });
  const payload = { installation: { id: 9 }, repository: { name: 'r', owner: { login: 'o' } } };
  await probot.webhooks.receive({ id: '1', name: 'push', payload: JSON.parse(JSON.stringify(payload)) });
  return urls;
}

describe('the App on GitHub Enterprise Server', () => {
  it('asks that server for everything, its access token included', async () => {
    vi.stubEnv('GHES_HOSTNAME', 'github.example.com');
    expect(await urlsAskedFor('https://github.example.com/api/v3')).toEqual([
      'https://github.example.com/api/v3/app/installations/9/access_tokens',
      'https://github.example.com/api/v3/repos/o/r',
      'https://github.example.com/api/v3/app/installations/9/access_tokens',
    ]);
  });

  it('asks github.com otherwise', async () => {
    vi.stubEnv('GHES_HOSTNAME', '');
    vi.stubEnv('GITHUB_API_URL', '');
    expect(await urlsAskedFor('https://api.github.com')).toEqual([
      'https://api.github.com/app/installations/9/access_tokens',
      'https://api.github.com/repos/o/r',
      'https://api.github.com/app/installations/9/access_tokens',
    ]);
  });

  it('needs only GHES_HOSTNAME, which Probot calls GHE_HOST', () => {
    expect(probotEnv({ GHES_HOSTNAME: 'github.example.com', APP_ID: '1' }).GHE_HOST).toBe('github.example.com');
    expect(probotEnv({ APP_ID: '1' })).toEqual({ APP_ID: '1' });
    expect(probotEnv({ GHES_HOSTNAME: 'a.example.com', GHE_HOST: 'b.example.com' }).GHE_HOST).toBe('b.example.com');
  });

  it('reads the environment when asked, since .env is loaded late', () => {
    const options = probotOptions();
    vi.stubEnv('GITHUB_API_URL', ''); // set in every GitHub workflow
    vi.stubEnv('GHES_HOSTNAME', 'late.example.com');
    expect(options.env?.GHE_HOST).toBe('late.example.com');
  });
});
