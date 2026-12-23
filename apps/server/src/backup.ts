import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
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

/**
 * Copies the database and the encrypted files into a new folder. The server can keep running.
 *
 * The copy is not exact, so that it is safe to go back to:
 * - It has no logins. One that has ended since would otherwise work again.
 * - All one-time prekeys count as used, because the apps delete the private half of each after its
 *   first use. A message for a used one could never be read. Apps upload new ones by themselves.
 */
export function createBackup(from: Storage, folder: string): BackupSummary {
  if (existsSync(folder)) throw new Error(`${folder} exists already`);
  if (!existsSync(from.databasePath)) throw new Error(`There is no ${from.databasePath}`);
  // Under another name until it is complete, so that half a backup is never taken for a whole one.
  const part = `${folder}.part`;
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
      if (statSync(join(folder, FILES, id), { throwIfNoEntry: false })?.size !== size) {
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
 * gets another name.
 */
export function restoreBackup(folder: string, to: Storage, now = new Date()): BackupSummary {
  const summary = checkBackup(folder);
  const suffix = `.before-restore-${now.toISOString().replaceAll(/[:.]/g, '-')}`;
  // SQLite finds an unfinished change by the name of its journal, so that has to move as well.
  for (const path of [to.databasePath, `${to.databasePath}-journal`, to.filesPath]) {
    if (existsSync(path)) renameSync(path, path + suffix);
  }
  mkdirSync(dirname(to.databasePath), { recursive: true });
  mkdirSync(to.filesPath, { recursive: true, mode: 0o700 });
  for (const id of readdirSync(join(folder, FILES))) {
    copyFileSync(join(folder, FILES, id), join(to.filesPath, id));
  }
  // Last, so that after a crash there is no database rather than one without its files.
  const part = `${to.databasePath}.part`;
  copyFileSync(join(folder, DATABASE), part);
  renameSync(part, to.databasePath);
  return summary;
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
