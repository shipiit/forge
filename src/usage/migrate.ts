import type { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, SCHEMA_VERSION } from './schema.js';

const versionOf = (db: DatabaseSync): number => Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0);

/**
 * Run whatever migrations this database has not seen.
 *
 * `user_version` is a SQLite-native integer with no table of its own, which
 * makes it the cheapest possible place to keep this. All of it is one
 * transaction: a process that dies halfway leaves nothing behind, and of two
 * that start together the second waits, then finds nothing left to do.
 */
export function migrate(db: DatabaseSync): number {
  if (versionOf(db) >= MIGRATIONS.length) return SCHEMA_VERSION;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const sql of MIGRATIONS.slice(versionOf(db))) db.exec(sql);
    // Not bindable in a PRAGMA, hence the interpolation of a constant.
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return SCHEMA_VERSION;
}
