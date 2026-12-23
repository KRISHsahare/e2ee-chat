import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './database.ts';
import { readEnvironment } from './environment.ts';
import { createChatServer } from './server.ts';

const fail = (error: unknown) => {
  console.error('Server failed:', error instanceof Error ? error.message : error);
  process.exit(1);
};
process.on('uncaughtException', fail);

const { port, host, metricsPort, config, ...paths } = readEnvironment(process.env);
const databasePath =
  paths.databasePath ?? fileURLToPath(new URL('../data/chat.db', import.meta.url));
const db = openDatabase(databasePath);
const server = createChatServer({
  db,
  config,
  filesPath: paths.filesPath ?? join(dirname(databasePath), 'files'),
  webRoot: fileURLToPath(new URL('../../web/dist', import.meta.url)),
});
server.http.listen(port, host, () => {
  // Not the host: sign-up works only at an allowed origin, and 0.0.0.0 is not an address to open.
  console.log(`Server listening on http://localhost:${String(port)}`);
});

// Not part of the public server, and only for programs on this computer or in this container.
const metrics = createServer((request, response) => {
  if (request.method !== 'GET' || request.url !== '/metrics') {
    response.writeHead(404).end();
    return;
  }
  response.setHeader('Content-Type', 'text/plain; version=0.0.4');
  response.end(server.metrics());
});
if (metricsPort !== undefined) metrics.listen(metricsPort, '127.0.0.1');

let isStopping = false;
const stop = () => {
  if (isStopping) process.exit(1); // Asked for twice, so it should not wait.
  isStopping = true;
  metrics.close();
  void server.shutdown().then(() => {
    db.close();
    process.exit(0);
  }, fail);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
