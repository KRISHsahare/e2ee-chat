/**
 * Measures what the load test does not: a quiet server, many open connections, files, a long queue,
 * a restart, and whether memory grows. Takes about a minute, and starts its own server.
 *
 *   npm run measure -w @e2ee-chat/server
 */
import { createHash, randomBytes } from 'node:crypto';
import { cpus } from 'node:os';
import { type Client, ORIGIN, toBase64 } from '../test/client.ts';
import { ServerProcess } from './server-process.ts';
import { milliseconds, startClients } from './statistics.ts';

const CONNECTIONS = 1000;
const FILE_BYTES = 25 * 1024 * 1024;
const QUEUE = 500;
const ROUNDS = 6;
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const since = (start: number) => `${(performance.now() - start).toFixed(0)} ms`;
const payload = randomBytes(400);

/** Sends one after another, and returns how long each took until the other side had it. */
async function talk(from: Client, to: Client, count: number): Promise<number[]> {
  const delays: number[] = [];
  for (let sent = 0; sent < count; sent += 1) {
    const start = performance.now();
    const [, received] = await Promise.all([from.send(to.username, payload), to.next()]);
    delays.push(performance.now() - start);
    to.ack(received);
  }
  return delays;
}

/** In groups, because the operating system refuses connections when too many wait at once. */
async function connectAll(clients: Client[]): Promise<void> {
  for (let start = 0; start < clients.length; start += 100) {
    await Promise.all(clients.slice(start, start + 100).map((client) => client.connect()));
  }
}

const pair = (clients: Client[]) => clients.slice(0, 2) as [Client, Client];

const server = new ServerProcess();
try {
  await server.start();
  console.log(`${cpus()[0]?.model.trim() ?? '?'}, ${process.platform}, Node ${process.version}`);

  const [a, b] = pair(await startClients(server.address, 'quiet', 2));
  await Promise.all([a.connect(), b.connect()]);
  await talk(a, b, 20); // The first ones are slower, until Node.js has optimized the code.
  console.table({ 'one pair, nobody else': milliseconds(await talk(a, b, 300)) });

  const crowd = await startClients(server.address, 'crowd', CONNECTIONS);
  const before = await server.heap();
  let start = performance.now();
  await connectAll(crowd);
  const connecting = since(start);
  console.table({
    [`${String(CONNECTIONS)} connections`]: {
      'opened in': connecting,
      'memory for each': `${(((await server.heap()) - before) / CONNECTIONS / 1024).toFixed(1)} KB`,
      ...milliseconds(await talk(a, b, 200)),
    },
  });

  const content = new Uint8Array(randomBytes(FILE_BYTES));
  const token = randomBytes(32);
  const path = `http://${server.address}/api/files/${createHash('sha256').update(token).digest('hex')}`;
  const headers = { Origin: ORIGIN, Cookie: a.cookie };
  start = performance.now();
  const stored = await fetch(path, { method: 'PUT', headers, body: content });
  const upload = since(start);
  start = performance.now();
  const answer = await fetch(path, { headers: { ...headers, 'X-File-Token': toBase64(token) } });
  const received = (await answer.arrayBuffer()).byteLength;
  if (!stored.ok || received !== FILE_BYTES) throw new Error('The file did not arrive');
  console.table({ 'a file of 25 MB': { upload, download: since(start) } });

  await b.disconnect();
  for (let sent = 0; sent < QUEUE; sent += 1) await a.send(b.username, payload);
  await server.stop();
  start = performance.now();
  await server.start();
  await connectAll([a, b, ...crowd]);
  const everyone = since(start);
  start = performance.now();
  for (let index = 0; index < QUEUE; index += 1) b.ack(await b.next());
  await b.settle();
  if ((await server.metric('waiting_messages')) !== 0) throw new Error('Messages were lost');
  console.table({
    'after a hard stop': {
      [`started, and ${String(CONNECTIONS + 2)} connected`]: everyone,
      [`${String(QUEUE)} waiting messages read`]: since(start),
    },
  });

  // Things that come and go. What stays in memory should not depend on how often.
  const heaps: string[] = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    await Promise.all(crowd.map((client) => client.disconnect()));
    await connectAll(crowd);
    await talk(a, b, 200);
    heaps.push(megabytes(await server.heap()));
  }
  console.table({ [`memory after each ${String(CONNECTIONS)} new connections`]: heaps });
  for (const client of [a, b, ...crowd]) client.socket?.terminate();
} finally {
  await server.remove();
}
