import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deviceIdOf } from './device-list.ts';

/**
 * Steps that bring a database up to date, in order. PRAGMA user_version counts how many it has had.
 * Never change a step that was released; add another. The first one also has to work for databases
 * from before versions were numbered, which have the tables already.
 */
export const MIGRATIONS = [
  `
  CREATE TABLE IF NOT EXISTS users (
    id                      INTEGER PRIMARY KEY,
    username                TEXT    NOT NULL UNIQUE,
    identity_key            BLOB    NOT NULL,
    identity_key_signature  BLOB    NOT NULL,
    signing_key             BLOB    NOT NULL,
    signed_prekey_id        INTEGER NOT NULL,
    signed_prekey           BLOB    NOT NULL,
    signed_prekey_signature BLOB    NOT NULL,
    created_at              INTEGER NOT NULL
  ) STRICT;

  -- Issued prekeys stay here, marked as issued, so the same key can never be uploaded again.
  CREATE TABLE IF NOT EXISTS one_time_prekeys (
    user_id    INTEGER NOT NULL REFERENCES users (id),
    key_id     INTEGER NOT NULL,
    public_key BLOB    NOT NULL,
    issued     INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, key_id),
    UNIQUE (user_id, public_key)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS login_challenges (
    challenge  BLOB    PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id),
    expires_at INTEGER NOT NULL
  ) STRICT;

  -- Only a hash of the session token is stored, so a stolen database cannot be used to log in.
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash BLOB    PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id),
    expires_at INTEGER NOT NULL
  ) STRICT;

  -- AUTOINCREMENT matters: seq must never be reused, because delivery resumes after the last one.
  CREATE TABLE IF NOT EXISTS messages (
    seq          INTEGER PRIMARY KEY AUTOINCREMENT,
    id           TEXT    NOT NULL UNIQUE,
    sender_id    INTEGER NOT NULL REFERENCES users (id),
    recipient_id INTEGER NOT NULL REFERENCES users (id),
    payload      BLOB    NOT NULL,
    queued_at    INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS messages_by_recipient ON messages (recipient_id, seq);
`,
  `
  -- Who does not want to hear from whom. The server has to know this to refuse the messages.
  CREATE TABLE blocks (
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    blocked_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, blocked_id)
  ) STRICT, WITHOUT ROWID;
`,
  `
  -- Null for prekeys with the older signature, which has no date.
  ALTER TABLE users ADD COLUMN signed_prekey_created_at INTEGER;

  -- All logins end once. Apps log in again by themselves.
  DROP TABLE sessions;
  CREATE TABLE sessions (
    token_hash   BLOB    PRIMARY KEY,
    -- Names the login in the list that its user sees. Useless without the token.
    id           TEXT    NOT NULL UNIQUE,
    user_id      INTEGER NOT NULL REFERENCES users (id),
    created_at   INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX sessions_by_user ON sessions (user_id);

  -- Names of deleted accounts. Nobody gets them again, or they could take a known contact's place.
  CREATE TABLE retired_usernames (
    username TEXT PRIMARY KEY
  ) STRICT, WITHOUT ROWID;
`,
  `
  -- For the quotas, which are checked for every message, and for deleting old messages.
  CREATE INDEX messages_by_sender ON messages (sender_id, recipient_id, length(payload));
  CREATE INDEX messages_by_time ON messages (queued_at);
`,
  `
  -- Encrypted files. The content lies in a folder, under the ID. The ID is the SHA-256 of a token
  -- that only the people in the chat know, and without which nobody can fetch the file.
  CREATE TABLE files (
    id          TEXT    PRIMARY KEY,
    owner_id    INTEGER NOT NULL REFERENCES users (id),
    size        INTEGER NOT NULL,
    uploaded_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX files_by_owner ON files (owner_id, size);
  CREATE INDEX files_by_time ON files (uploaded_at);
`,
  `
  -- An account can have several devices, each with its own keys, prekeys, logins and queue. The keys
  -- in "users" stay the identity of the account. They are also the keys of its first device.
  -- AUTOINCREMENT matters: a slow request must never reach the device of a later account.
  CREATE TABLE devices (
    id                       INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id                  INTEGER NOT NULL REFERENCES users (id),
    -- The name for everyone else. It follows from the keys, see device-list.ts.
    public_id                BLOB    NOT NULL,
    is_first                 INTEGER NOT NULL,
    identity_key             BLOB    NOT NULL,
    identity_key_signature   BLOB    NOT NULL,
    signing_key              BLOB    NOT NULL,
    -- Null until a new device has logged in and uploaded one.
    signed_prekey_id         INTEGER,
    signed_prekey            BLOB,
    signed_prekey_signature  BLOB,
    signed_prekey_created_at INTEGER,
    -- Removed devices stay here, so that they can never be added again.
    removed_at               INTEGER,
    UNIQUE (user_id, public_id)
  ) STRICT;
  CREATE UNIQUE INDEX devices_first ON devices (user_id) WHERE is_first = 1;
  INSERT INTO devices (id, user_id, public_id, is_first, identity_key, identity_key_signature,
      signing_key, signed_prekey_id, signed_prekey, signed_prekey_signature,
      signed_prekey_created_at)
    SELECT id, id, device_id(identity_key, signing_key), 1, identity_key, identity_key_signature,
      signing_key, signed_prekey_id, signed_prekey, signed_prekey_signature,
      signed_prekey_created_at
    FROM users;
  ALTER TABLE users DROP COLUMN signed_prekey_id;
  ALTER TABLE users DROP COLUMN signed_prekey;
  ALTER TABLE users DROP COLUMN signed_prekey_signature;
  ALTER TABLE users DROP COLUMN signed_prekey_created_at;

  -- Signed by the first device. The server passes them on and cannot make one.
  CREATE TABLE device_lists (
    user_id   INTEGER NOT NULL REFERENCES users (id),
    number    INTEGER NOT NULL,
    body      TEXT    NOT NULL,
    signature BLOB    NOT NULL,
    PRIMARY KEY (user_id, number)
  ) STRICT;

  -- Issued prekeys stay here, marked as issued, so the same key can never be uploaded again.
  ALTER TABLE one_time_prekeys RENAME TO old_prekeys;
  CREATE TABLE one_time_prekeys (
    device_id  INTEGER NOT NULL REFERENCES devices (id),
    key_id     INTEGER NOT NULL,
    public_key BLOB    NOT NULL,
    issued     INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (device_id, key_id),
    UNIQUE (device_id, public_key)
  ) STRICT;
  INSERT INTO one_time_prekeys SELECT user_id, key_id, public_key, issued FROM old_prekeys;
  DROP TABLE old_prekeys;

  -- They live for a minute. An app that was just logging in tries again.
  DROP TABLE login_challenges;
  CREATE TABLE login_challenges (
    challenge  BLOB    PRIMARY KEY,
    device_id  INTEGER NOT NULL REFERENCES devices (id),
    expires_at INTEGER NOT NULL
  ) STRICT;

  -- The IDs of users and their first devices are the same up to here, and only here.
  ALTER TABLE sessions ADD COLUMN device_id INTEGER REFERENCES devices (id);
  UPDATE sessions SET device_id = user_id;
  ALTER TABLE messages ADD COLUMN device_id INTEGER REFERENCES devices (id);
  UPDATE messages SET device_id = recipient_id;
  CREATE INDEX messages_by_device ON messages (device_id, seq);
  DROP INDEX messages_by_sender;
  CREATE INDEX messages_by_sender ON messages (sender_id, device_id, length(payload));
`,
  `
  -- An account that was moved to new keys, and the proof: its last list with a recovery key in it,
  -- and what that key signed. Contacts check it themselves.
  CREATE TABLE recoveries (
    user_id        INTEGER PRIMARY KEY REFERENCES users (id),
    list           TEXT    NOT NULL,
    list_signature BLOB    NOT NULL,
    signature      BLOB    NOT NULL
  ) STRICT;
`,
  `
  -- Tells the push services who sends. It has nothing to do with the encryption of messages.
  CREATE TABLE push_key (
    id          INTEGER PRIMARY KEY CHECK (id = 1),
    private_key BLOB    NOT NULL
  ) STRICT;

  -- Where a device can be woken, if its user asked for that.
  CREATE TABLE push_subscriptions (
    device_id INTEGER PRIMARY KEY REFERENCES devices (id),
    address   TEXT    NOT NULL UNIQUE,
    kinds     TEXT    NOT NULL,
    -- How many pushes went out since the device was connected, and when the last one did.
    sent      INTEGER NOT NULL DEFAULT 0,
    sent_at   INTEGER NOT NULL DEFAULT 0,
    saved_at  INTEGER NOT NULL
  ) STRICT;
`,
];

/** Everything stops while this server waits for another process, so it must not wait for long. */
const LOCK_TIMEOUT_MS = 200;
const SQLITE_BUSY = 5;

/** Whether another process was using the database for too long. Trying again later may work. */
export const isBusy = (error: unknown): boolean =>
  error instanceof Error &&
  'errcode' in error &&
  typeof error.errcode === 'number' &&
  (error.errcode & 0xff) === SQLITE_BUSY;

/** Opens the SQLite database, creating its folder and updating its tables if needed. */
export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  // Nobody is connected yet, so there is time to wait for another process.
  const db = new DatabaseSync(path, { timeout: 5000 });
  // By default SQLite leaves deleted rows readable in the file. These settings overwrite them
  // and avoid a write-ahead log, which would keep copies of deleted messages.
  db.exec('PRAGMA journal_mode = TRUNCATE; PRAGMA secure_delete = ON; PRAGMA foreign_keys = ON;');
  db.function('device_id', { deterministic: true }, (identityKey, signingKey) =>
    deviceIdOf(identityKey as Uint8Array, signingKey as Uint8Array),
  );
  try {
    migrate(db);
    db.exec(`PRAGMA busy_timeout = ${String(LOCK_TIMEOUT_MS)}`);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

function migrate(db: DatabaseSync): void {
  transaction(db, () => {
    const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (row.user_version > MIGRATIONS.length) {
      throw new Error('The database was made by a newer version of this server');
    }
    for (const step of MIGRATIONS.slice(row.user_version)) db.exec(step);
    db.exec(`PRAGMA user_version = ${String(MIGRATIONS.length)}`);
  });
}

/** Runs a function in a transaction, undoing everything if it throws. It must be synchronous. */
export function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
