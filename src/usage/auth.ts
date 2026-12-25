import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { pruneAudit } from './audit.js';
import { createSession, pruneSessions } from './sessions.js';

export { logout, pruneSessions, SESSION_TTL_MS, verifySession } from './sessions.js';

/**
 * Accounts for the dashboard.
 *
 * The dashboard shows repository names, actor logins, pull-request numbers and
 * error strings — it is not something to leave on a public port. A single
 * shared token was enough for one person on a laptop and is not enough for a
 * team: it cannot be revoked for one person, it says nothing about who looked,
 * and it ends up pasted into a group chat.
 *
 * So: named accounts, and sessions issued against them. The shared token still
 * works — scripts and CI need something that does not expire — but a human
 * signs in.
 *
 * Passwords are stored as scrypt hashes with a per-password salt. Nothing here
 * ever writes, logs or returns a password, and a session token is stored only
 * as its SHA-256, so a stolen database cannot be replayed as a login.
 */

const KEYLEN = 64;

interface Cost {
  N: number;
  r: number;
  p: number;
}

/** OWASP's scrypt setting for 32 MB of memory. */
const COST: Cost = { N: 32_768, r: 8, p: 3 };
/** What a hash that does not say was made with: node's defaults. */
const OLD_COST: Cost = { N: 16_384, r: 8, p: 1 };

function derive(password: string, salt: Buffer, length: number, cost: Cost): Promise<Buffer> {
  return new Promise((done, fail) => {
    scrypt(password, salt, length, { ...cost, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? fail(err) : done(key)));
  });
}

/** Password rules, kept to the one that actually matters: length. */
export const MIN_PASSWORD_LENGTH = 12;

export interface DashboardUser {
  username: string;
  createdAt: number;
  lastLogin?: number;
}

const PREFIX = `scrypt$${COST.N}$${COST.r}$${COST.p}$`;

/**
 * `scrypt$N$r$p$<salt-hex>$<hash-hex>`.
 *
 * The salt is stored beside the hash because it must be: it is not a secret,
 * it exists so two people who chose the same password do not share a hash.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, KEYLEN, COST);
  return `${PREFIX}${salt.toString('hex')}$${hash.toString('hex')}`;
}

function parseHash(stored: string): { cost: Cost; salt: Buffer; hash: Buffer } | undefined {
  const [scheme, ...rest] = stored.split('$');
  const cost = rest.length === 5 ? { N: Number(rest[0]), r: Number(rest[1]), p: Number(rest[2]) } : OLD_COST;
  const [salt, hash] = rest.slice(-2);
  if (scheme !== 'scrypt' || (rest.length !== 2 && rest.length !== 5) || !salt || !hash) return undefined;
  return { cost, salt: Buffer.from(salt, 'hex'), hash: Buffer.from(hash, 'hex') };
}

/** Constant-time: a wrong password must not leak how wrong it was. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const known = parseHash(stored);
  if (!known || known.hash.length === 0) return false;
  try {
    return timingSafeEqual(await derive(password, known.salt, known.hash.length, known.cost), known.hash);
  } catch {
    return false;
  }
}

/** Why a password was refused, or null if it is fine. */
export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `A password needs at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  return null;
}

export function normaliseUsername(username: string): string {
  return username.trim().toLowerCase();
}

/** Create an account, or fail loudly if the name is taken. */
export async function createUser(db: DatabaseSync, username: string, password: string): Promise<void> {
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  const name = normaliseUsername(username);
  if (!name) throw new Error('A username is required.');

  const exists = db.prepare('SELECT 1 FROM dashboard_users WHERE username = ?').get(name);
  if (exists) throw new Error(`There is already an account called "${name}".`);

  db.prepare('INSERT INTO dashboard_users (username, password_hash, created_at) VALUES (?, ?, ?)').run(
    name,
    await hashPassword(password),
    Date.now(),
  );
}

/** Change a password, and end every session that used the old one. */
export async function setPassword(db: DatabaseSync, username: string, password: string): Promise<void> {
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  const name = normaliseUsername(username);
  const res = db
    .prepare('UPDATE dashboard_users SET password_hash = ? WHERE username = ?')
    .run(await hashPassword(password), name);
  if (!res.changes) throw new Error(`No account called "${name}".`);
  // A password change that leaves the old sessions alive has not changed
  // anything for whoever was already signed in.
  db.prepare('DELETE FROM dashboard_sessions WHERE username = ?').run(name);
}

export function removeUser(db: DatabaseSync, username: string): boolean {
  const name = normaliseUsername(username);
  db.prepare('DELETE FROM dashboard_sessions WHERE username = ?').run(name);
  return db.prepare('DELETE FROM dashboard_users WHERE username = ?').run(name).changes > 0;
}

export function listUsers(db: DatabaseSync): DashboardUser[] {
  const rows = db
    .prepare('SELECT username, created_at, last_login FROM dashboard_users ORDER BY username')
    .all() as Array<{ username: string; created_at: number; last_login: number | null }>;
  return rows.map((r) => ({
    username: r.username,
    createdAt: r.created_at,
    ...(r.last_login ? { lastLogin: r.last_login } : {}),
  }));
}

export function userCount(db: DatabaseSync): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM dashboard_users').get() as { n: number };
  return row.n;
}

export function hasUser(db: DatabaseSync, username: string): boolean {
  return db.prepare('SELECT 1 FROM dashboard_users WHERE username = ?').get(normaliseUsername(username)) !== undefined;
}

/** Whether this is the account's password. An account that does not exist takes as long to say no. */
export async function checkPassword(db: DatabaseSync, username: string, password: string): Promise<boolean> {
  const name = normaliseUsername(username);
  const stored = db.prepare('SELECT password_hash h FROM dashboard_users WHERE username = ?').get(name)?.h;
  if (typeof stored !== 'string') {
    await derive(password, randomBytes(16), KEYLEN, COST);
    return false;
  }
  if (!(await verifyPassword(password, stored))) return false;
  if (!stored.startsWith(PREFIX)) {
    // The only moment the password is here to be hashed again at today's cost.
    db.prepare('UPDATE dashboard_users SET password_hash = ? WHERE username = ?').run(await hashPassword(password), name);
  }
  return true;
}

/**
 * Sign in.
 *
 * Returns a token, or null. Deliberately one `null` for "no such user" and
 * "wrong password": telling them apart is how somebody enumerates accounts.
 */
export async function login(db: DatabaseSync, username: string, password: string, now = Date.now(), userAgent = ''): Promise<string | null> {
  if (!(await checkPassword(db, username, password))) return null;
  const name = normaliseUsername(username);
  const token = createSession(db, name, now, userAgent);
  db.prepare('UPDATE dashboard_users SET last_login = ? WHERE username = ?').run(now, name);
  pruneSessions(db, now);
  pruneAudit(db, now);
  return token;
}
