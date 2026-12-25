import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { mountDashboard } from '../../src/usage/serve.js';
import { hashPassword, login, verifyPassword } from '../../src/usage/auth.js';
import { DAY, HOUR, PASSWORD, TOKEN, usageServer } from '../helpers/usageServer.js';

let s: Awaited<ReturnType<typeof usageServer>>;
beforeEach(async () => {
  s = await usageServer();
});
afterEach(() => s.close());

describe('a request nobody should send', () => {
  it.each(['//', '/%zz', '/api/%zz', '//%zz//', '/api/runs/%'])('gets an answer and not a crash: %s', async (target) => {
    const res = await s.raw('GET', target);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect((await s.raw('GET', '/api/auth')).status).toBe(200);
  });

  it('cannot take the App down through its mount', async () => {
    const handlers: Array<(req: IncomingMessage, res: ServerResponse, next: () => void) => void> = [];
    mountDashboard(() => ({ use: (h) => handlers.push(h) }), { FORGE_USAGE_DB: `${s.dir}/usage.db`, FORGE_DASHBOARD_TOKEN: 't' });
    const status = await new Promise<number>((done) => {
      const res = { writeHead: (n: number) => (done(n), res), end: () => res };
      handlers[0]?.({ url: '//', headers: {}, method: 'GET' } as unknown as IncomingMessage, res as unknown as ServerResponse, () => done(-1));
    });
    expect(status).toBe(401);
  });

  it.each(['/api/runs?limit=abc', '/api/summary?days=-4', '/api/summary?days=x', '/api/breakdown?by=password_hash', '/api/runs/search?sort=id;drop', '/api/runs/search?offset=-1', '/api/findings/search?severity=bogus'])(
    'is told so, rather than failing inside the database: %s',
    async (target) => {
      expect((await s.get(target)).status).toBe(400);
    },
  );

  it('learns nothing about the inside from an error', async () => {
    s.rec.database.exec('DROP TABLE tool_calls');
    const res = await s.get('/api/tools');
    expect(res.status).toBe(500);
    expect(res.text).not.toMatch(/tool_calls|SELECT|sqlite/i);
    expect(s.logged.join()).toContain('tool_calls');
  });

  it('may only use the methods there are', async () => {
    expect((await s.raw('DELETE', '/api/runs', { authorization: `Bearer ${TOKEN}` })).status).toBe(405);
  });
});

describe('the session cookie', () => {
  it('is out of reach of scripts and other sites, and the token is not in the answer', async () => {
    const { res } = await s.signIn();
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).not.toMatch(/Secure/);
    expect(JSON.parse(res.text)).toEqual({ username: 'alice' });
  });

  it('is only ever sent over https when it was made over https', async () => {
    const { res } = await s.signIn({ 'x-forwarded-proto': 'https' });
    expect(String(res.headers['set-cookie'])).toMatch(/^__Secure-forge_session=.*; Secure/);
    expect(res.headers['strict-transport-security']).toBeTruthy();
  });

  it('reads data, and stops working after signing out', async () => {
    const { cookie } = await s.signIn();
    expect((await s.raw('GET', '/api/summary', { cookie })).status).toBe(200);
    const out = await s.raw('POST', '/api/logout', { cookie, origin: s.base });
    expect(String(out.headers['set-cookie'])).toMatch(/Max-Age=0/);
    expect((await s.raw('GET', '/api/summary', { cookie })).status).toBe(401);
  });

  it.each([
    ['another origin', { origin: 'https://evil.example' }],
    ['another site', { 'sec-fetch-site': 'cross-site' }],
    ['a sibling site', { 'sec-fetch-site': 'same-site' }],
    ['no origin at all', {}],
  ])('does not let %s act for the person', async (_who, headers) => {
    const { cookie } = await s.signIn();
    expect((await s.raw('POST', '/api/logout', { cookie, ...headers })).status).toBe(403);
    expect((await s.raw('GET', '/api/me', { cookie })).status).toBe(200);
  });

  it('cannot be planted by another site signing somebody in', async () => {
    const { res } = await s.signIn({ origin: 'https://evil.example' });
    expect(res.status).toBe(403);
  });

  it('ends after twelve idle hours, and a page left open does not count as use', async () => {
    const { cookie } = await s.signIn();
    s.clock.now += 11 * HOUR;
    expect((await s.raw('GET', '/api/me', { cookie, 'x-forge-background': '1' })).status).toBe(200);
    s.clock.now += 2 * HOUR;
    expect((await s.raw('GET', '/api/me', { cookie })).status).toBe(401);
  });

  it('ends after a week, however much it is used', async () => {
    const { cookie } = await s.signIn();
    for (let i = 0; i < 16; i++) {
      s.clock.now += 10 * HOUR;
      expect((await s.raw('GET', '/api/me', { cookie })).status).toBe(200);
    }
    s.clock.now += 9 * HOUR;
    expect((await s.raw('GET', '/api/me', { cookie })).status).toBe(401);
  });
});

describe('a secret in an address', () => {
  it('opens nothing: addresses end up in logs and histories', async () => {
    const token = await login(s.rec.database, 'alice', PASSWORD, s.clock.now);
    expect((await s.raw('GET', `/api/summary?token=${TOKEN}`)).status).toBe(401);
    expect((await s.raw('GET', `/api/summary?token=${token}`)).status).toBe(401);
  });
});

describe('what every answer carries', () => {
  it.each(['/', '/api/auth', '/api/summary', '/api/nope'])('%s cannot be framed, sniffed or cached with a referrer', async (target) => {
    const { headers } = await s.raw('GET', target, { authorization: `Bearer ${TOKEN}` });
    expect(headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['x-frame-options']).toBe('DENY');
  });

  it('keeps a transcript out of caches', async () => {
    const id = await s.run();
    await s.rec.putArtifact(id, 'transcript', '<script>alert(1)</script>');
    const [artifact] = (await s.get(`/api/runs/${id}`)).json.artifacts;
    const res = await s.raw('GET', `/api/artifacts/${artifact.id}`, { authorization: `Bearer ${TOKEN}` });
    expect(res.headers['content-type']).toMatch(/text\/plain/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-security-policy']).toMatch(/sandbox/);
  });
});

describe('an account looking after itself', () => {
  const post = (target: string, cookie: string, body: unknown) => s.raw('POST', target, { cookie, origin: s.base }, body);

  it('changes its password, which ends every other session', async () => {
    const [mine, other] = [await s.signIn(), await s.signIn()];
    expect((await post('/api/account/password', mine.cookie, { current: 'wrong-wrong-wrong', next: 'another-long-password' })).status).toBe(403);
    expect((await post('/api/account/password', mine.cookie, { current: PASSWORD, next: 'short' })).status).toBe(400);
    const res = await post('/api/account/password', mine.cookie, { current: PASSWORD, next: 'another-long-password' });
    expect(res.status).toBe(200);
    const fresh = String(res.headers['set-cookie']?.[0]).split(';')[0] ?? '';
    expect((await s.raw('GET', '/api/me', { cookie: fresh })).status).toBe(200);
    expect((await s.raw('GET', '/api/me', { cookie: mine.cookie })).status).toBe(401);
    expect((await s.raw('GET', '/api/me', { cookie: other.cookie })).status).toBe(401);
  });

  it('sees its sessions and ends one, without ever seeing a token', async () => {
    const [mine, other] = [await s.signIn({ 'user-agent': 'Laptop' }), await s.signIn({ 'user-agent': 'Phone' })];
    const listed = await s.raw('GET', '/api/account/sessions', { cookie: mine.cookie });
    const sessions = JSON.parse(listed.text) as Array<{ id: string; current: boolean; user_agent: string }>;
    expect(sessions.map((x) => [x.user_agent, x.current])).toEqual(expect.arrayContaining([['Laptop', true], ['Phone', false]]));
    expect(listed.text).not.toContain(mine.cookie.split('=')[1]);
    expect(listed.text).not.toContain('token_hash');
    await post('/api/account/sessions/revoke', mine.cookie, { id: sessions.find((x) => !x.current)?.id });
    expect((await s.raw('GET', '/api/me', { cookie: other.cookie })).status).toBe(401);
    expect((await s.raw('GET', '/api/me', { cookie: mine.cookie })).status).toBe(200);
  });

  it('is not something the shared token has', async () => {
    const auth = { authorization: `Bearer ${TOKEN}` };
    expect((await s.raw('GET', '/api/account/sessions', auth)).status).toBe(403);
    expect((await s.raw('POST', '/api/account/password', auth, { current: 'x', next: 'y' })).status).toBe(403);
  });

  it('leaves a trail of who came in, who failed, and who opened a transcript', async () => {
    const { cookie } = await s.signIn();
    await s.raw('POST', '/api/login', { origin: s.base }, { username: 'alice', password: 'nope-nope-nope', cookie: true });
    await s.raw('POST', '/api/login', { origin: s.base }, { username: 'my-password-typed-here', password: 'x', cookie: true });
    const id = await s.run();
    await s.rec.putArtifact(id, 'transcript', 'hello');
    const [artifact] = (await s.get(`/api/runs/${id}`)).json.artifacts;
    await s.raw('GET', `/api/artifacts/${artifact.id}`, { cookie });
    const trail = (await s.raw('GET', '/api/account/activity', { cookie })).text;
    expect((JSON.parse(trail) as Array<{ action: string }>).map((e) => e.action).sort()).toEqual(['artifact_opened', 'login', 'login_failed']);
    const all = JSON.stringify(s.rec.database.prepare('SELECT * FROM dashboard_audit').all());
    expect(all).not.toContain('my-password-typed-here');
  });
});

describe('guessing passwords', () => {
  it('does not fill the memory with made-up names or run unlimited hashes at once', async () => {
    const many = await Promise.all(Array.from({ length: 80 }, (_, i) => s.raw('POST', '/api/login', { origin: s.base }, { username: `u${i}`, password: 'x'.repeat(12) })));
    const codes = new Set(many.map((r) => r.status));
    expect(codes).toEqual(new Set([401, 429]));
  }, 20_000);

  it('stores the cost with the hash, and still reads hashes made before it did', async () => {
    const made = await hashPassword(PASSWORD);
    expect(made).toMatch(/^scrypt\$32768\$8\$3\$/);
    expect(await verifyPassword(PASSWORD, made)).toBe(true);
    const { scryptSync } = await import('node:crypto');
    const old = `scrypt$${'ab'.repeat(16)}$${scryptSync(PASSWORD, Buffer.from('ab'.repeat(16), 'hex'), 64).toString('hex')}`;
    expect(await verifyPassword(PASSWORD, old)).toBe(true);
    s.rec.database.prepare('UPDATE dashboard_users SET password_hash = ?').run(old);
    await login(s.rec.database, 'alice', PASSWORD);
    const now = s.rec.database.prepare('SELECT password_hash h FROM dashboard_users').get();
    expect(String(now?.h)).toMatch(/^scrypt\$32768/);
  });
});

it('prunes the trail after half a year', async () => {
  await s.signIn();
  s.clock.now += 181 * DAY;
  const { cookie } = await s.signIn();
  expect(JSON.parse((await s.raw('GET', '/api/account/activity', { cookie })).text)).toHaveLength(1);
});
