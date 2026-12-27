/**
 * The real server with an empty database. Only the rate limits are higher, because here many
 * users sign up from one address at the same time. The database is a file, so that the key swap
 * demo can change it.
 *
 * offline.e2e.ts starts its own one, with another built page (WEB_ROOT), the same database again
 * (KEEP_DATA), a page that comes late (PAGE_DELAY_MS) and a higher OLDEST_APP.
 */
import { appendFileSync, rmSync, writeFileSync } from 'node:fs';
import type { RequestListener } from 'node:http';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from '../../server/src/config.ts';
import { openDatabase } from '../../server/src/database.ts';
import { readEnvironment } from '../../server/src/environment.ts';
import { createChatServer } from '../../server/src/server.ts';

const port = Number(process.env['SERVER_PORT']);
const databasePath = process.env['DATABASE_PATH'];
if (!databasePath) throw new Error('DATABASE_PATH is not set');
const filesPath = `${databasePath}-files`;
if (!process.env['KEEP_DATA']) {
  for (const end of ['', '-wal', '-shm']) rmSync(databasePath + end, { force: true });
  rmSync(filesPath, { recursive: true, force: true });
}
const environment = readEnvironment(process.env).config;
const limit = { max: 1000, windowMs: 60_000 };

/** Nothing here may contact a real push service. */
const pushesPath = process.env['PUSHES_PATH'];
if (pushesPath) writeFileSync(pushesPath, '');

const { http } = createChatServer({
  sendPush: (url) => {
    if (pushesPath) appendFileSync(pushesPath, `${url as string}\n`);
    return Promise.resolve(new Response(null, { status: 201 }));
  },
  db: openDatabase(databasePath),
  filesPath,
  config: {
    // Off by default. One test file has a server of its own, where linking is on.
    devicesPerUser: Number(process.env['DEVICES_PER_USER'] ?? DEFAULT_CONFIG.devicesPerUser),
    // Off as well, unless CALLS is set.
    relay: environment.relay ?? null,
    push: environment.push ?? null,
    largeGroups: environment.largeGroups ?? false,
    offlinePages: environment.offlinePages ?? DEFAULT_CONFIG.offlinePages,
    oldestApp: Number(process.env['OLDEST_APP'] ?? DEFAULT_CONFIG.oldestApp),
    // The second one is used by the key swap demo.
    allowedOrigins: [`http://localhost:${String(port)}`, 'http://localhost:5173'],
    rateLimits: {
      ...DEFAULT_CONFIG.rateLimits,
      register: limit,
      login: limit,
      connect: limit,
      link: limit,
      relay: limit,
    },
  },
  webRoot: process.env['WEB_ROOT'] ?? fileURLToPath(new URL('../dist', import.meta.url)),
});

const delay = Number(process.env['PAGE_DELAY_MS'] ?? 0);
if (delay > 0) {
  const answer = http.listeners('request') as RequestListener[];
  http.removeAllListeners('request');
  http.on('request', (request, response) => {
    const send = () => {
      for (const listener of answer) listener(request, response);
    };
    setTimeout(send, request.url === '/' ? delay : 0);
  });
}
http.listen(port, 'localhost');
