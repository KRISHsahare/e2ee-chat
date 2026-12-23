/**
 * Measures how many messages the server passes on, and how long that takes. It starts its own
 * server and deletes its data afterwards. The payload is random, because the server cannot tell it
 * from an encrypted one.
 *
 *   npm run load-test -w @e2ee-chat/server -- [pairs] [seconds]
 */
import { cpus } from 'node:os';
import { Client } from '../test/client.ts';
import { ServerProcess } from './server-process.ts';
import { milliseconds, startClients } from './statistics.ts';

/** About what a short text needs after encryption. */
const PAYLOAD_BYTES = 400;
const pairs = Number(process.argv[2] ?? 100);
const seconds = Number(process.argv[3] ?? 20);

const server = new ServerProcess();
try {
  await server.start();
  const clients = await startClients(server.address, 'load', pairs * 2);
  await Promise.all(clients.map((client) => client.connect()));

  const payload = Buffer.from(crypto.getRandomValues(new Uint8Array(PAYLOAD_BYTES)));
  const delays: number[] = [];
  const end = performance.now() + seconds * 1000;
  // Each pair sends the next message as soon as the last one has arrived and was confirmed.
  const talk = async (from: Client, to: Client) => {
    while (performance.now() < end) {
      const before = performance.now();
      const [, received] = await Promise.all([from.send(to.username, payload), to.next()]);
      delays.push(performance.now() - before);
      to.ack(received);
    }
  };
  await Promise.all(
    clients.flatMap((client, index) => {
      const other = clients[index + 1];
      return index % 2 === 0 && other ? [talk(client, other)] : [];
    }),
  );

  const longestStop = (await server.metric('event_loop_delay_max_seconds')) * 1000;
  console.table({
    computer: `${cpus()[0]?.model.trim() ?? '?'}, ${process.platform}, Node ${process.version}`,
    connections: clients.length,
    'messages per second': Math.round(delays.length / seconds),
    ...milliseconds(delays),
    'longest stop of the server': `${longestStop.toFixed(0)} ms`,
    'memory of the server': `${((await server.metric('memory_bytes')) / 1024 / 1024).toFixed(0)} MB`,
    'still waiting afterwards': await server.metric('waiting_messages'),
  });
  for (const client of clients) client.socket?.terminate();
} finally {
  await server.remove();
}
