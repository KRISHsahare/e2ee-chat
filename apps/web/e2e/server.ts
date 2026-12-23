/**
 * The real server with an empty database. Only the rate limits are higher, because here many
 * users sign up from one address at the same time. The database is a file, so that the key swap
 * demo can change it.
 */
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from '../../server/src/config.ts';
import { openDatabase } from '../../server/src/database.ts';
import { createChatServer } from '../../server/src/server.ts';

const port = Number(process.env['SERVER_PORT']);
const databasePath = process.env['DATABASE_PATH'];
if (!databasePath) throw new Error('DATABASE_PATH is not set');
rmSync(databasePath, { force: true });
const filesPath = `${databasePath}-files`;
rmSync(filesPath, { recursive: true, force: true });
const limit = { max: 1000, windowMs: 60_000 };

createChatServer({
  db: openDatabase(databasePath),
  filesPath,
  config: {
    // The second one is used by the key swap demo.
    allowedOrigins: [`http://localhost:${String(port)}`, 'http://localhost:5173'],
    rateLimits: { ...DEFAULT_CONFIG.rateLimits, register: limit, login: limit, connect: limit },
  },
  webRoot: fileURLToPath(new URL('../dist', import.meta.url)),
}).http.listen(port, 'localhost');
