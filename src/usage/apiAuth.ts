import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { audit } from './audit.js';
import { hasUser, login, normaliseUsername } from './auth.js';
import { cameFrom, json, readCookie, readJson, sessionCookie, type Headers } from './http.js';
import { hashing, throttle } from './limits.js';
import { readSession, SESSION_MAX_MS } from './sessions.js';

/**
 * Who a request turned out to be, if anyone.
 *
 * The shared token is for scripts and CI: it never expires, so it is
 * deliberately not a person. A session belongs to a named account and can be
 * ended on its own, which is the whole reason accounts exist.
 */
export type Identity = { as: 'token' } | { as: 'user'; username: string; session: string; via: 'cookie' | 'bearer' };

export interface AuthOptions {
  db: DatabaseSync;
  token: string;
  origin?: string;
  now?: () => number;
}

/** Constant-time, so a wrong token leaks nothing about how wrong it was. */
function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The credential on a request. Never from the address: those are kept in logs and histories. */
export function presented(req: IncomingMessage): { token: string; via: 'cookie' | 'bearer' } {
  const header = req.headers.authorization ?? '';
  return header.startsWith('Bearer ') ? { token: header.slice(7), via: 'bearer' } : { token: readCookie(req), via: 'cookie' };
}

export function identify(req: IncomingMessage, token: string, db?: DatabaseSync, now = Date.now()): Identity | undefined {
  const given = presented(req);
  if (!given.token) return undefined;
  if (given.via === 'bearer' && token && tokenMatches(given.token, token)) return { as: 'token' };
  // A page refreshing itself on a timer is not a person using it.
  const session = db && readSession(db, given.token, now, !req.headers['x-forge-background']);
  return session && { as: 'user', username: session.username, session: session.id, via: given.via };
}

export function authorized(req: IncomingMessage, token: string, db?: DatabaseSync): boolean {
  return identify(req, token, db) !== undefined;
}

/**
 * Sign in.
 *
 * One error for every failure, whether the account exists, the password is
 * wrong, or there are no accounts at all. The page asks for a cookie, which no
 * script can read; only a caller that did not is given the token itself.
 */
export async function handleLogin(opts: AuthOptions, req: IncomingMessage, res: ServerResponse, headers: Headers, path: string): Promise<true> {
  // Another site could otherwise sign somebody in as an account it controls.
  if (cameFrom(req) === 'other' && req.headers.origin !== opts.origin) return json(res, 403, { error: 'wrong origin' }, headers);

  const now = (opts.now ?? Date.now)();
  const body = await readJson(req);
  const username = typeof body.username === 'string' ? normaliseUsername(body.username).slice(0, 100) : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (throttle.blocked(username)) return json(res, 429, { error: 'Too many attempts. Wait a minute and try again.' }, headers);

  const attempt = username && password ? await hashing(() => login(opts.db, username, password, now, req.headers['user-agent'])) : { value: null };
  if (!attempt) return json(res, 429, { error: 'Too many people are signing in at once. Try again in a moment.' }, headers);
  const token = attempt.value;
  if (!token) {
    throttle.failed(username);
    // What was typed is only written down when it is an account: people type passwords into the wrong box.
    if (hasUser(opts.db, username)) audit(opts.db, now, username, 'login_failed');
    return json(res, 401, { error: 'That username and password do not match.' }, headers);
  }
  throttle.clear(username);
  audit(opts.db, now, username, 'login');
  if (body.cookie !== true) return json(res, 200, { token, username }, headers);
  return json(res, 200, { username }, { ...headers, ...sessionCookie(req, token, path, SESSION_MAX_MS) });
}
