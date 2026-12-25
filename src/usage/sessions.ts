import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/**
 * Who is signed in.
 *
 * A token is stored only as its digest, so a copy of the database cannot be
 * replayed as a login. The `id` beside it is what a person ends a session by:
 * it can be shown, because it opens nothing.
 */

/** How long a session lasts without being used. */
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** How long it lasts at all, so that a stolen one is not kept alive forever. */
export const SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000;
/** Every page load is a dozen requests; one write a minute is enough to say somebody is there. */
const TOUCH_EVERY_MS = 60_000;

const digest = (token: string): string => createHash('sha256').update(token).digest('hex');

export function createSession(db: DatabaseSync, username: string, now: number, userAgent = ''): string {
  const token = randomBytes(32).toString('hex');
  db.prepare(
    `INSERT INTO dashboard_sessions (token_hash, id, username, created_at, last_seen, expires_at, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(digest(token), randomBytes(8).toString('hex'), username, now, now, now + SESSION_TTL_MS, userAgent.slice(0, 200));
  return token;
}

/** Whose session is this? `touch` says a person did something, which is what keeps it alive. */
export function readSession(db: DatabaseSync, token: string, now = Date.now(), touch = true): { username: string; id: string } | undefined {
  if (!token) return undefined;
  const hash = digest(token);
  const row = db.prepare('SELECT id, username, created_at, last_seen, expires_at FROM dashboard_sessions WHERE token_hash = ?').get(hash);
  if (!row) return undefined;
  if (Number(row.expires_at) <= now) {
    db.prepare('DELETE FROM dashboard_sessions WHERE token_hash = ?').run(hash);
    return undefined;
  }
  if (touch && now - Number(row.last_seen) >= TOUCH_EVERY_MS) {
    const expires = Math.min(now + SESSION_TTL_MS, Number(row.created_at) + SESSION_MAX_MS);
    db.prepare('UPDATE dashboard_sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?').run(now, expires, hash);
  }
  return { username: String(row.username), id: String(row.id) };
}

export function verifySession(db: DatabaseSync, token: string, now = Date.now()): string | undefined {
  return readSession(db, token, now)?.username;
}

export function listSessions(db: DatabaseSync, username: string, now = Date.now()): Array<Record<string, unknown>> {
  return db
    .prepare('SELECT id, created_at, last_seen, expires_at, user_agent FROM dashboard_sessions WHERE username = ? AND expires_at > ? ORDER BY last_seen DESC')
    .all(username, now);
}

/** End one of an account's own sessions, or with no id all of them but `keep`. */
export function revokeSessions(db: DatabaseSync, username: string, which: { id: string } | { keep: string }): number {
  const [test, id] = 'id' in which ? ['id = ?', which.id] : ['id <> ?', which.keep];
  return Number(db.prepare(`DELETE FROM dashboard_sessions WHERE username = ? AND ${test}`).run(username, id).changes);
}

export function logout(db: DatabaseSync, token: string): void {
  if (token) db.prepare('DELETE FROM dashboard_sessions WHERE token_hash = ?').run(digest(token));
}

/** Expired sessions are rows nobody will ever read again. */
export function pruneSessions(db: DatabaseSync, now = Date.now()): number {
  return Number(db.prepare('DELETE FROM dashboard_sessions WHERE expires_at <= ?').run(now).changes);
}
