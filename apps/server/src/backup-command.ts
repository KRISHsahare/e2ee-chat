/**
 * Backs up the server, or goes back to a backup. Finds the data by the same settings as the server.
 *
 *   node apps/server/dist/backup-command.js create  <new folder>
 *   node apps/server/dist/backup-command.js check   <folder>
 *   node apps/server/dist/backup-command.js restore <folder>    (only while the server is stopped)
 */
import { checkBackup, createBackup, restoreBackup } from './backup.ts';
import { readEnvironment } from './environment.ts';

const [action, folder] = process.argv.slice(2);
process.umask(0o077); // Nobody else on this computer needs to read it.

try {
  if (folder === undefined) throw new Error('Usage: create, check or restore, and a folder');
  const storage = readEnvironment(process.env);
  const run = {
    create: () => createBackup(storage, folder),
    check: () => checkBackup(folder),
    restore: () => restoreBackup(folder, storage),
  }[action ?? ''];
  if (!run) throw new Error(`Unknown action ${action ?? ''}. Use create, check or restore`);
  console.log(JSON.stringify({ [action ?? '']: 'ok', ...run() }));
} catch (error) {
  console.error('Backup failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
