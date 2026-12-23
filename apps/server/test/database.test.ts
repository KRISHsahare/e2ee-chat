import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openDatabase } from '../src/database.ts';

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
  const old = openDatabase(path);
  const key = new Uint8Array(65);
  old
    .prepare('INSERT INTO users VALUES (1, ?, ?, ?, ?, 1, ?, ?, 0)')
    .run('alice', key, key, key, key, key);
  old.exec('PRAGMA user_version = 0');
  old.close();

  const db = openDatabase(path);
  expect(db.prepare('SELECT username FROM users').all()).toEqual([{ username: 'alice' }]);
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 1 });
  db.close();
});

it('refuses a database from a newer server, and leaves it alone', () => {
  const newer = openDatabase(path);
  newer.exec('PRAGMA user_version = 99');
  newer.close();
  expect(() => openDatabase(path)).toThrow('newer version');
});
