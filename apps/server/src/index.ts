import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './database.ts';
import { readEnvironment } from './environment.ts';
import { consoleLog, errorFields } from './log.ts';
import { createChatServer } from './server.ts';

let isRunning = false;
const fail = (error: unknown) => {
  // Before the start, the message says which setting is wrong. Later it could hold data of a user.
  const message = !isRunning && error instanceof Error ? { message: error.message } : {};
  consoleLog('server_failed', { ...errorFields(error), ...message });
  process.exit(1);
};
process.on('uncaughtException', fail);

const { port, host, metricsPort, metricsHost, config, databasePath, filesPath } = readEnvironment(
  process.env,
);
const db = openDatabase(databasePath);
const server = createChatServer({
  db,
  config,
  filesPath,
  webRoot: fileURLToPath(new URL('../../web/dist', import.meta.url)),
});
server.http.listen(port, host, () => {
  // Not the host: sign-up works only at an allowed origin, and 0.0.0.0 is not an address to open.
  isRunning = true;
  consoleLog('server_started', { address: `http://localhost:${String(port)}` });
});

// Not part of the public server. Without METRICS_HOST, only programs on this computer reach it.
const metrics = createServer((request, response) => {
  if (request.method !== 'GET' || request.url !== '/metrics') {
    response.writeHead(404).end();
    return;
  }
  try {
    const text = server.metrics();
    response.setHeader('Content-Type', 'text/plain; version=0.0.4');
    response.end(text);
  } catch (error) {
    // For example a locked database. That must not end the server.
    consoleLog('metrics_failed', errorFields(error));
    response.writeHead(503).end();
  }
});
if (metricsPort !== undefined) metrics.listen(metricsPort, metricsHost);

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
