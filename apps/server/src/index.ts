import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from './config.ts';
import { openDatabase } from './database.ts';
import { createChatServer } from './server.ts';

const port = Number(process.env['SERVER_PORT'] ?? 3001);
const host = process.env['HOST'] ?? '127.0.0.1';
const databasePath =
  process.env['DATABASE_PATH'] ?? fileURLToPath(new URL('../data/chat.db', import.meta.url));
const allowedOrigins = process.env['ALLOWED_ORIGINS']?.split(',').map((origin) => origin.trim()) ??
  // The web page is either hosted by Vite during development, or by this server.
  [...DEFAULT_CONFIG.allowedOrigins, `http://localhost:${String(port)}`];

const { http } = createChatServer({
  db: openDatabase(databasePath),
  config: { allowedOrigins },
  webRoot: fileURLToPath(new URL('../../web/dist', import.meta.url)),
});

http.on('error', (error) => {
  console.error('Server failed:', error.message);
  process.exit(1);
});
http.listen(port, host, () => {
  // Not the host: sign-up works only at an allowed origin, and 0.0.0.0 is not an address to open.
  console.log(`Server listening on http://localhost:${String(port)}`);
});
