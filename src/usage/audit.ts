import type { DatabaseSync } from 'node:sqlite';

/** Who came in, and what they took. No passwords, tokens or addresses, and never a username that is not an account. */

export type AuditAction = 'login' | 'login_failed' | 'logout' | 'password_changed' | 'session_ended' | 'artifact_opened' | 'exported';

const KEEP_MS = 180 * 24 * 60 * 60 * 1000;

export function audit(db: DatabaseSync, at: number, actor: string, action: AuditAction, detail = ''): void {
  db.prepare('INSERT INTO dashboard_audit (at, actor, action, detail) VALUES (?, ?, ?, ?)').run(at, actor, action, detail.slice(0, 200));
}

export function pruneAudit(db: DatabaseSync, now: number): void {
  db.prepare('DELETE FROM dashboard_audit WHERE at < ?').run(now - KEEP_MS);
}

/** Newest first; everybody's when no account is named. */
export function auditTrail(db: DatabaseSync, actor?: string, limit = 50): Array<Record<string, unknown>> {
  return db
    .prepare(`SELECT at, actor, action, detail FROM dashboard_audit ${actor === undefined ? '' : 'WHERE actor = ?'} ORDER BY at DESC, rowid DESC LIMIT ?`)
    .all(...(actor === undefined ? [limit] : [actor, limit]));
}
