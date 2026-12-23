/**
 * The real server with an empty database. Only the rate limits are higher, because here many
 * users sign up from one address at the same time.
 */
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from '../../server/src/config.ts';
import { openDatabase } from '../../server/src/database.ts';
import { createChatServer } from '../../server/src/server.ts';

const port = Number(process.env['SERVER_PORT']);
const limit = { max: 1000, windowMs: 60_000 };

createChatServer({
  db: openDatabase(':memory:'),
  config: {
    allowedOrigins: [`http://localhost:${String(port)}`],
    rateLimits: { ...DEFAULT_CONFIG.rateLimits, register: limit, login: limit, connect: limit },
  },
  webRoot: fileURLToPath(new URL('../dist', import.meta.url)),
}).http.listen(port, 'localhost');
