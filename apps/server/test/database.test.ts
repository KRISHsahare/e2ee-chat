import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, openDatabase } from '../src/database.ts';

let folder: string;
let path: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'e2ee-chat-'));
  path = join(folder, 'chat.db');
});
afterEach(() => {
  rmSync(folder, { recursive: true });
});

it('keeps the data of a database from before versions were numbered', () => {
  writeOld(1, 0);

  const db = openDatabase(path);
  expect(db.prepare('SELECT username FROM users').all()).toEqual([{ username: 'alice' }]);
  expect(db.prepare('PRAGMA user_version').get()).toEqual({
    user_version: MIGRATIONS.length,
  });
  db.close();
});

it('ends the logins of the version before, and keeps users and messages', () => {
  writeOld(
    2,
    2,
    `INSERT INTO sessions VALUES (x'01', 1, 9e15);
    INSERT INTO messages VALUES (1, 'a', 1, 1, x'02', 0)`,
  );
  const db = openDatabase(path);
  const rows = (table: string) => db.prepare(`SELECT * FROM ${table}`).all();
  expect(rows('users')).toMatchObject([{ username: 'alice', signed_prekey_created_at: null }]);
  expect(rows('messages')).toHaveLength(1);
  expect(rows('sessions')).toEqual([]);
  db.close();
});

/** A database with one user, as an earlier version left it. */
function writeOld(steps: number, version: number, more = ''): void {
  const old = new DatabaseSync(path);
  for (const step of MIGRATIONS.slice(0, steps)) old.exec(step);
  const key = new Uint8Array(65);
  old
    .prepare('INSERT INTO users VALUES (1, ?, ?, ?, ?, 1, ?, ?, 0)')
    .run('alice', key, key, key, key, key);
  old.exec(`${more}; PRAGMA user_version = ${String(version)}`);
  old.close();
}

it('refuses a database from a newer server, and leaves it alone', () => {
  const newer = openDatabase(path);
  newer.exec('PRAGMA user_version = 99');
  newer.close();
  expect(() => openDatabase(path)).toThrow('newer version');
});
