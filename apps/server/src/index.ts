import { fileURLToPath } from 'node:url';
import { openDatabase } from './database.ts';
import { createChatServer } from './server.ts';

const port = Number(process.env['SERVER_PORT'] ?? 3001);
const host = process.env['HOST'] ?? '127.0.0.1';
const databasePath =
  process.env['DATABASE_PATH'] ?? fileURLToPath(new URL('../data/chat.db', import.meta.url));

const server = createChatServer(openDatabase(databasePath));

server.on('error', (error) => {
  console.error('Server failed:', error.message);
  process.exit(1);
});
server.listen(port, host, () => {
  console.log(`Server listening on http://${host}:${String(port)}`);
});
