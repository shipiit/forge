import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS, PRAGMAS } from '../../src/usage/schema.js';
import { migrate } from '../../src/usage/migrate.js';

const file = () => path.join(mkdtempSync(path.join(os.tmpdir(), 'forge-migrate-')), 'usage.db');
const versionOf = (db: DatabaseSync) => db.prepare('PRAGMA user_version').get()?.user_version;
const tablesOf = (db: DatabaseSync) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);

/** A database one version behind, whose upgrade stops in the middle as if the process had died. */
function stopHalfway(at: string): void {
  const db = new DatabaseSync(at);
  for (const sql of MIGRATIONS.slice(0, -1)) db.exec(sql);
  db.exec(`PRAGMA user_version = ${MIGRATIONS.length - 1}`);
  const last = MIGRATIONS.at(-1) ?? '';
  const exec = db.exec.bind(db);
  db.exec = (sql) => {
    if (sql !== last) return exec(sql);
    exec(sql.slice(0, sql.indexOf('CREATE TABLE')));
    throw new Error('killed');
  };
  expect(() => migrate(db)).toThrow('killed');
  db.close();
}

it('waits for a lock before it does anything that takes one', () => {
  expect(PRAGMAS.trim().split('\n')[0]).toMatch(/busy_timeout/);
});

describe('bringing a database up to date', () => {
  it('runs every migration once', () => {
    const db = new DatabaseSync(file());
    migrate(db);
    expect(versionOf(db)).toBe(MIGRATIONS.length);
    migrate(db);
    expect(tablesOf(db)).toContain('dashboard_audit');
  });

  it('opens again after a migration was cut off', () => {
    const at = file();
    stopHalfway(at);
    const db = new DatabaseSync(at);
    expect(versionOf(db)).toBe(MIGRATIONS.length - 1);
    expect(tablesOf(db)).toContain('dashboard_sessions');
    migrate(db);
    expect(versionOf(db)).toBe(MIGRATIONS.length);
  });

  it('leaves alone what another process brought up to date in the meantime', () => {
    const at = file();
    const [mine, theirs] = [new DatabaseSync(at), new DatabaseSync(at)];
    const prepare = mine.prepare.bind(mine);
    let isFirst = true;
    mine.prepare = (sql) => {
      const statement = prepare(sql);
      if (!isFirst) return statement;
      isFirst = false;
      const seen = statement.get();
      migrate(theirs); // after this one looked at the version, before it acts on it
      return Object.assign(prepare(sql), { get: () => seen });
    };
    migrate(mine);
    expect(versionOf(mine)).toBe(MIGRATIONS.length);
  });
});
