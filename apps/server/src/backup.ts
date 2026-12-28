import { createHash } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from './database.ts';

export interface Storage {
  databasePath: string;
  filesPath: string;
}

export interface BackupSummary {
  users: number;
  messages: number;
  files: number;
}

const DATABASE = 'chat.db';
const FILES = 'files';
/** One line for each file, in the form that the program sha256sum reads. */
const CHECKSUMS = 'checksums.txt';

/**
 * Copies the database and the encrypted files into a new folder. The server can keep running.
 *
 * The copy is not exact, so that it is safe to go back to:
 * - It has no logins, and nothing for pushes. What has ended since would otherwise work again.
 * - All one-time prekeys count as used, because the apps delete the private half of each after its
 *   first use. A message for a used one could never be read. Apps upload new ones by themselves.
 */
export function createBackup(from: Storage, folder: string): BackupSummary {
  if (existsSync(folder)) throw new Error(`${folder} exists already`);
  if (!existsSync(from.databasePath)) throw new Error(`There is no ${from.databasePath}`);
  // Under another name until it is complete, so that half a backup is never taken for a whole one.
  const part = `${folder}.part`;
  rmSync(part, { recursive: true, force: true }); // From one that was interrupted.
  mkdirSync(join(part, FILES), { recursive: true, mode: 0o700 });
  try {
    const source = new DatabaseSync(from.databasePath, { timeout: 5000 });
    try {
      requireVersion(source);
      source.prepare('VACUUM INTO ?').run(join(part, DATABASE));
    } finally {
      source.close();
    }
    const copy = new DatabaseSync(join(part, DATABASE));
    try {
      copy.exec(`PRAGMA secure_delete = ON; DELETE FROM sessions; DELETE FROM login_challenges;
        DELETE FROM push_subscriptions; DELETE FROM push_key;
        UPDATE one_time_prekeys SET issued = 1`);
      const rows = copy.prepare('SELECT id FROM files').all() as { id: string }[];
      for (const { id } of rows) {
        const path = join(from.filesPath, id);
        // Somebody may have deleted it since the database was copied.
        if (existsSync(path)) copyFileSync(path, join(part, FILES, id));
        else copy.prepare('DELETE FROM files WHERE id = ?').run(id);
      }
    } finally {
      copy.close();
    }
    const names = [DATABASE, ...readdirSync(join(part, FILES)).map((id) => `${FILES}/${id}`)];
    const lines = names.map((name) => `${hashOf(join(part, name))}  ${name}\n`);
    writeFileSync(join(part, CHECKSUMS), lines.join(''));
    const summary = checkBackup(part);
    renameSync(part, folder);
    return summary;
  } catch (error) {
    rmSync(part, { recursive: true, force: true });
    throw error;
  }
}

/** Reads a whole backup, and throws if something in it is damaged or missing. */
export function checkBackup(folder: string): BackupSummary {
  const path = join(folder, DATABASE);
  if (!existsSync(path)) throw new Error(`${folder} is not a backup`);
  // Backups from before there were checksums have none.
  const hashes = existsSync(join(folder, CHECKSUMS))
    ? new Map(
        readFileSync(join(folder, CHECKSUMS), 'utf8')
          .split('\n')
          .map((line) => [line.slice(66), line.slice(0, 64)]),
      )
    : undefined;
  const hasChanged = (name: string) =>
    hashes !== undefined && hashes.get(name) !== hashOf(join(folder, name));
  if (hasChanged(DATABASE)) throw new Error('The database in the backup is damaged or missing');
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    requireVersion(db);
    const { result } = db
      .prepare('SELECT integrity_check AS result FROM pragma_integrity_check()')
      .get() as {
      result: string;
    };
    if (result !== 'ok') throw new Error('The database in the backup is damaged');
    const files = db.prepare('SELECT id, size FROM files').all() as { id: string; size: number }[];
    for (const { id, size } of files) {
      const found = statSync(join(folder, FILES, id), { throwIfNoEntry: false });
      if (found?.size !== size || hasChanged(`${FILES}/${id}`)) {
        throw new Error('A file in the backup is damaged or missing');
      }
    }
    const count = (table: string) =>
      (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
    return { users: count('users'), messages: count('messages'), files: files.length };
  } finally {
    db.close();
  }
}

/**
 * Puts a backup in place. The server must not be running. What was there before is not deleted, but
 * gets another name. If something fails, everything goes back to where it was.
 */
export function restoreBackup(folder: string, to: Storage, now = new Date()): BackupSummary {
  const summary = checkBackup(folder);
  const suffix = `.before-restore-${now.toISOString().replaceAll(/[:.]/g, '-')}`;
  const { databasePath, filesPath } = to;
  const parts = { database: `${databasePath}.part`, files: `${filesPath}.part` };
  const moved: [from: string, to: string][] = [];
  const move = (from: string, target: string) => {
    renameSync(from, target);
    moved.push([from, target]);
  };
  try {
    // Copying can fail, for example on a full disk, so it comes before anything is moved.
    rmSync(parts.files, { recursive: true, force: true });
    mkdirSync(dirname(databasePath), { recursive: true });
    mkdirSync(parts.files, { recursive: true, mode: 0o700 });
    copyFileSync(join(folder, DATABASE), parts.database);
    // Some ways of copying a backup leave out an empty folder.
    const files = join(folder, FILES);
    for (const id of existsSync(files) ? readdirSync(files) : []) {
      copyFileSync(join(files, id), join(parts.files, id));
    }
    // The files go first and the database comes last. The server deletes files that its database
    // does not know, so the old files must never be there without the old database.
    // SQLite finds an unfinished change by the name of its journal, so that has to move as well.
    for (const path of [filesPath, databasePath, `${databasePath}-journal`]) {
      if (existsSync(path)) move(path, path + suffix);
    }
    move(parts.files, filesPath);
    move(parts.database, databasePath);
    return summary;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    try {
      for (const [from, target] of moved.reverse()) renameSync(target, from);
    } catch {
      throw new Error(
        `Do not start the server. Some of its data still has names that end in ${suffix}. Remove that ending first. ${reason}`,
        { cause: error },
      );
    }
    rmSync(parts.files, { recursive: true, force: true });
    rmSync(parts.database, { force: true });
    throw new Error(`Nothing was changed. ${reason}`, { cause: error });
  }
}

/** In parts, because a database can be larger than the memory. */
function hashOf(path: string): string {
  const hash = createHash('sha256');
  const part = Buffer.alloc(1024 * 1024);
  const file = openSync(path, 'r');
  try {
    for (let length; (length = readSync(file, part)) > 0;) hash.update(part.subarray(0, length));
  } finally {
    closeSync(file);
  }
  return hash.digest('hex');
}

function requireVersion(db: DatabaseSync): void {
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as {
    user_version: number;
  };
  if (version !== MIGRATIONS.length) {
    throw new Error(
      `The database has version ${String(version)}, but this program needs ${String(MIGRATIONS.length)}. Use the version of AEGIS that made it`,
    );
  }
}
