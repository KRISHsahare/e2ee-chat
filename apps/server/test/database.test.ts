import { createHash } from 'node:crypto';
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
  expect(rows('users')).toMatchObject([{ username: 'alice' }]);
  expect(rows('devices')).toMatchObject([{ signed_prekey_created_at: null }]);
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
    .prepare(
      `INSERT INTO users (id, username, identity_key, identity_key_signature, signing_key,
         signed_prekey_id, signed_prekey, signed_prekey_signature, created_at)
       VALUES (1, ?, ?, ?, ?, 1, ?, ?, 0)`,
    )
    .run('alice', key, key, key, key, key);
  old.exec(`${more}; PRAGMA user_version = ${String(version)}`);
  old.close();
}

it('makes the one device of every account its first device, and loses nothing', () => {
  const old = new DatabaseSync(path);
  for (const step of MIGRATIONS.slice(0, 5)) old.exec(step);
  const key = (value: number) => new Uint8Array(65).fill(value);
  const signature = (value: number) => new Uint8Array(64).fill(value);
  const user = old.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?, 7, ?)');
  // A gap in the IDs, as a deleted account leaves it. And a prekey from before they had a date.
  user.run(2, 'alice', key(1), signature(2), key(3), 9, key(4), signature(5), 1234);
  user.run(5, 'bob', key(11), signature(12), key(13), 1, key(14), signature(15), null);
  old.exec(`
    INSERT INTO one_time_prekeys VALUES (2, 1, x'01', 1), (2, 2, x'02', 0), (5, 1, x'01', 0);
    INSERT INTO sessions VALUES (x'0a', 's1', 2, 1, 2, 9e15), (x'0b', 's2', 5, 3, 4, 9e15);
    INSERT INTO messages VALUES (3, 'a', 2, 5, x'aa', 1), (4, 'b', 5, 2, x'bb', 2), (8, 'c', 2, 5, x'cc', 3);
    INSERT INTO login_challenges VALUES (x'0c', 2, 9e15);
    INSERT INTO blocks VALUES (2, 5);
    INSERT INTO files VALUES ('f', 2, 10, 1);
    DELETE FROM messages WHERE seq = 8;
    PRAGMA user_version = 5`);
  old.close();

  const db = openDatabase(path);
  const all = (sql: string) => db.prepare(sql).all();
  // Safety numbers are made from the name and these two keys.
  expect(all('SELECT id, username, identity_key, signing_key, created_at FROM users')).toEqual([
    { id: 2, username: 'alice', identity_key: key(1), signing_key: key(3), created_at: 7 },
    { id: 5, username: 'bob', identity_key: key(11), signing_key: key(13), created_at: 7 },
  ]);
  const publicId = (identity: Uint8Array, signing: Uint8Array) =>
    new Uint8Array(
      createHash('sha256')
        .update('e2ee-chat/v1/hash/device-id\0')
        .update(identity)
        .update(signing)
        .digest()
        .subarray(0, 16),
    );
  const devices = all('SELECT * FROM devices ORDER BY user_id');
  expect(devices).toMatchObject([
    {
      user_id: 2,
      is_first: 1,
      public_id: publicId(key(1), key(3)),
      identity_key: key(1),
      identity_key_signature: signature(2),
      signing_key: key(3),
      signed_prekey_id: 9,
      signed_prekey: key(4),
      signed_prekey_signature: signature(5),
      signed_prekey_created_at: 1234,
      removed_at: null,
    },
    { user_id: 5, is_first: 1, public_id: publicId(key(11), key(13)), signed_prekey_id: 1 },
  ]);
  const [alice, bob] = devices.map(({ id }) => id);
  expect(all('SELECT * FROM one_time_prekeys ORDER BY device_id, key_id')).toEqual([
    { device_id: alice, key_id: 1, public_key: new Uint8Array([1]), issued: 1 },
    { device_id: alice, key_id: 2, public_key: new Uint8Array([2]), issued: 0 },
    { device_id: bob, key_id: 1, public_key: new Uint8Array([1]), issued: 0 },
  ]);
  expect(all('SELECT id, user_id, device_id, expires_at FROM sessions ORDER BY id')).toEqual([
    { id: 's1', user_id: 2, device_id: alice, expires_at: 9e15 },
    { id: 's2', user_id: 5, device_id: bob, expires_at: 9e15 },
  ]);
  expect(all('SELECT seq, id, recipient_id, device_id, payload FROM messages')).toEqual([
    { seq: 3, id: 'a', recipient_id: 5, device_id: bob, payload: new Uint8Array([0xaa]) },
    { seq: 4, id: 'b', recipient_id: 2, device_id: alice, payload: new Uint8Array([0xbb]) },
  ]);
  expect(all('SELECT * FROM blocks')).toHaveLength(1);
  expect(all('SELECT * FROM files')).toHaveLength(1);
  // Nobody has a list before their app signed one. The server must not make one up.
  expect(all('SELECT * FROM device_lists')).toEqual([]);
  // Delivery resumes after the last number, so none may come back.
  db.exec(
    "INSERT INTO messages (id, sender_id, recipient_id, payload, queued_at) VALUES ('d', 2, 5, x'dd', 4)",
  );
  expect(all("SELECT seq FROM messages WHERE id = 'd'")).toEqual([{ seq: 9 }]);
  expect(all('PRAGMA foreign_key_check')).toEqual([]);
  expect(all('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
  db.close();
});

it('changes nothing if the step to devices fails halfway', () => {
  writeOld(5, 5, 'CREATE TABLE device_lists (surprise INTEGER)');
  expect(() => openDatabase(path)).toThrow('already exists');
  const db = new DatabaseSync(path);
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 5 });
  expect(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'devices'").get()).toBeUndefined();
  expect(db.prepare('SELECT signed_prekey_id FROM users').all()).toEqual([{ signed_prekey_id: 1 }]);
  db.close();
});

it('gives the same tables from every earlier version, and keeps the user', () => {
  const tables = (db: DatabaseSync) =>
    db.prepare('SELECT type, name, sql FROM sqlite_schema ORDER BY name').all();
  const fresh = openDatabase(':memory:');
  for (let version = 1; version < MIGRATIONS.length; version += 1) {
    const old = new DatabaseSync(path);
    old.function('device_id', { varargs: true }, () => new Uint8Array(16));
    for (const step of MIGRATIONS.slice(0, version)) old.exec(step);
    // Since version 6, prekeys belong to devices.
    const [columns, values] =
      version < 6
        ? [', signed_prekey_id, signed_prekey, signed_prekey_signature', ", 1, x'', x''"]
        : ['', ''];
    old.exec(`INSERT INTO users (id, username, identity_key, identity_key_signature, signing_key,
        created_at ${columns}) VALUES (1, 'alice', x'', x'', x'', 0 ${values});
      PRAGMA user_version = ${String(version)}`);
    old.close();

    const db = openDatabase(path);
    expect(tables(db), `from version ${String(version)}`).toEqual(tables(fresh));
    expect(db.prepare('SELECT username FROM users').all()).toEqual([{ username: 'alice' }]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db.close();
    rmSync(path);
  }
  fresh.close();
});

it('refuses a database from a newer server, and leaves it alone', () => {
  const newer = openDatabase(path);
  newer.exec('PRAGMA user_version = 99');
  newer.close();
  expect(() => openDatabase(path)).toThrow('newer version');
});
