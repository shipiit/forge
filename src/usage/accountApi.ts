import type { IncomingMessage, ServerResponse } from 'node:http';
import { audit, auditTrail } from './audit.js';
import { cookiePath, type ApiOptions } from './apiOptions.js';
import { presented, type Identity } from './apiAuth.js';
import { checkPassword, passwordProblem, setPassword } from './auth.js';
import { cameFrom, json, readJson, sessionCookie, type Headers } from './http.js';
import { hashing, throttle } from './limits.js';
import { createSession, listSessions, logout, revokeSessions, SESSION_MAX_MS } from './sessions.js';

/**
 * What somebody can do to their own account from the page.
 *
 * Creating and removing accounts is not here on purpose. That takes a shell on
 * the server, so a stolen session cannot make itself a second way in.
 */
export async function accountRoutes(opts: ApiOptions, who: Identity, route: string, req: IncomingMessage, res: ServerResponse, headers: Headers): Promise<boolean> {
  const { db } = opts;
  const now = (opts.now ?? Date.now)();
  const post = req.method === 'POST';

  if (route === '/api/me') return json(res, 200, who.as === 'user' ? { username: who.username } : { username: null, token: true }, headers);

  // The browser attaches the cookie whoever asks, so the request has to show that the page asked.
  const cookied = who.as === 'user' && who.via === 'cookie';
  if (post && cookied && cameFrom(req) !== 'same') return json(res, 403, { error: 'wrong origin' }, headers);

  if (route === '/api/logout' && post) {
    logout(db, presented(req).token);
    if (who.as === 'user') audit(db, now, who.username, 'logout');
    return json(res, 200, { ok: true }, { ...headers, ...(cookied ? sessionCookie(req, '', cookiePath(opts), 0) : {}) });
  }
  if (!route.startsWith('/api/account/')) return false;
  if (who.as !== 'user') return json(res, 403, { error: 'The shared token is not an account.' }, headers);

  if (route === '/api/account/sessions' && !post) {
    return json(res, 200, listSessions(db, who.username, now).map((s) => ({ ...s, current: s.id === who.session })), headers);
  }
  if (route === '/api/account/activity' && !post) return json(res, 200, auditTrail(db, who.username), headers);

  if (route === '/api/account/sessions/revoke' && post) {
    const { id } = await readJson(req);
    const ended = revokeSessions(db, who.username, typeof id === 'string' ? { id } : { keep: who.session });
    if (ended) audit(db, now, who.username, 'session_ended', String(ended));
    return json(res, 200, { ended }, headers);
  }
  if (route === '/api/account/password' && post) return changePassword(opts, who, req, res, headers, now);
  return false;
}

async function changePassword(
  opts: ApiOptions,
  who: Extract<Identity, { as: 'user' }>,
  req: IncomingMessage,
  res: ServerResponse,
  headers: Headers,
  now: number,
): Promise<true> {
  const { current, next } = await readJson(req);
  const problem = typeof next === 'string' ? passwordProblem(next) : 'A new password is required.';
  if (problem || typeof next !== 'string') return json(res, 400, { error: problem }, headers);
  if (throttle.blocked(who.username)) return json(res, 429, { error: 'Too many attempts. Wait a minute and try again.' }, headers);

  // Asked for again, so that a page left open is not enough to take the account.
  const right = await hashing(() => checkPassword(opts.db, who.username, typeof current === 'string' ? current : ''));
  if (!right) return json(res, 429, { error: 'Busy. Try again in a moment.' }, headers);
  if (!right.value) {
    throttle.failed(who.username);
    return json(res, 403, { error: 'That is not your current password.' }, headers);
  }
  await setPassword(opts.db, who.username, next);
  audit(opts.db, now, who.username, 'password_changed');
  const token = createSession(opts.db, who.username, now, req.headers['user-agent']);
  if (who.via === 'bearer') return json(res, 200, { ok: true, token }, headers);
  return json(res, 200, { ok: true }, { ...headers, ...sessionCookie(req, token, cookiePath(opts), SESSION_MAX_MS) });
}
