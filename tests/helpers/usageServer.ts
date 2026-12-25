import http from 'node:http';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { serveUsage } from '../../src/usage/api.js';
import { createUser } from '../../src/usage/auth.js';
import { SQLiteRecorder } from '../../src/usage/sqlite.js';
import type { RunMeta, RunOutcome } from '../../src/usage/types.js';

export const PASSWORD = 'a-long-enough-password';
export const TOKEN = 'shared-token-for-scripts';
export const NOW = Date.UTC(2026, 5, 15, 12);
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** The dashboard on a real port, over a real database: what a browser or an attacker talks to. */
export async function usageServer(opts: { origin?: string; clock?: { now: number } } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-usage-'));
  const clock = opts.clock ?? { now: NOW };
  const rec = new SQLiteRecorder({ file: path.join(dir, 'usage.db'), now: () => clock.now });
  await createUser(rec.database, 'alice', PASSWORD);
  const logged: string[] = [];
  const api = {
    db: rec.database,
    artifactDir: path.join(dir, 'artifacts'),
    token: TOKEN,
    now: () => clock.now,
    log: (m: string) => void logged.push(m),
    ...(opts.origin ? { origin: opts.origin } : {}),
  };
  const server = http.createServer((req, res) => {
    void serveUsage(api, req, res).then((handled) => handled || res.writeHead(404).end());
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  /** Raw, so a path reaches the server exactly as written. */
  const raw = (method: string, target: string, headers: Record<string, string> = {}, body?: unknown) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((done, fail) => {
      const req = http.request({ host: '127.0.0.1', port, method, path: target, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers } }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, text }));
      });
      req.on('error', fail);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });

  const get = async (target: string) => {
    const res = await raw('GET', target, { authorization: `Bearer ${TOKEN}` });
    return { ...res, json: res.text ? JSON.parse(res.text) : undefined };
  };

  /** Signed in the way the page does it. Returns the cookie to send back. */
  const signIn = async (headers: Record<string, string> = {}) => {
    const res = await raw('POST', '/api/login', { origin: base, ...headers }, { username: 'alice', password: PASSWORD, cookie: true });
    return { res, cookie: String(res.headers['set-cookie']?.[0] ?? '').split(';')[0] ?? '' };
  };

  let made = 0;
  const run = async (meta: Partial<RunMeta> = {}, end: Partial<RunOutcome> | null = {}) => {
    const startedAt = meta.startedAt ?? NOW - HOUR - made++ * 1000;
    const id = await rec.startRun({ host: 'github.com', owner: 'acme', repo: 'web', surface: 'app', flow: 'review', trigger: 'pull_request.opened', provider: 'openai', model: 'm', ...meta, startedAt });
    if (end) await rec.endRun(id, { endedAt: startedAt + 60_000, status: 'ok', iterations: 1, usage: { inputTokens: 1, outputTokens: 1 }, usd: 1, usdUncached: 2, ...end });
    return id;
  };

  const close = async () => {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await rec.close();
    await fs.rm(dir, { recursive: true, force: true });
  };
  return { api, base, clock, close, dir, get, logged, raw, rec, run, signIn };
}
