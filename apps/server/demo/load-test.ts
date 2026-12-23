/**
 * Measures how many messages the server passes on, and how long that takes. It starts its own
 * server with an empty database in a temporary folder, in a process of its own, and deletes it
 * afterwards. The payload is random, because the server cannot tell it from an encrypted one.
 *
 *   npm run load-test -w @e2ee-chat/server -- [pairs] [seconds]
 */
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { createChatServer } from '../src/server.ts';
import { Client } from '../test/client.ts';

/** About what a short text needs after encryption. */
const PAYLOAD_BYTES = 400;

if (process.send) runServer(process.argv[2] ?? '');
else await measure(Number(process.argv[2] ?? 100), Number(process.argv[3] ?? 20));

function runServer(path: string): void {
  const none = { max: 1e9, windowMs: 60_000 };
  const { register: _r, login: _l, socketMessage: _s, ...rest } = DEFAULT_CONFIG.rateLimits;
  const server = createChatServer({
    db: openDatabase(path),
    // All clients have one address here, and write much faster than people do.
    config: { rateLimits: { ...rest, register: none, login: none, socketMessage: none } },
    log: () => undefined,
  });
  server.http.listen(0, '127.0.0.1', () => {
    process.send?.({ port: (server.http.address() as AddressInfo).port });
  });
  process.on('message', () => process.send?.({ metrics: server.metrics() }));
}

async function measure(pairs: number, seconds: number): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), 'e2ee-chat-load-'));
  const child = fork(fileURLToPath(import.meta.url), [join(folder, 'chat.db')]);
  try {
    const [{ port }] = (await once(child, 'message')) as [{ port: number }];
    const address = `127.0.0.1:${String(port)}`;
    const names = Array.from({ length: pairs * 2 }, (_, index) => `load_${String(index)}`);
    const clients: Client[] = [];
    for (let start = 0; start < names.length; start += 20) {
      const part = names.slice(start, start + 20).map((name) => Client.start(address, name));
      clients.push(...(await Promise.all(part)));
    }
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

    child.send('metrics');
    const [{ metrics }] = (await once(child, 'message')) as [{ metrics: string }];
    const metric = (name: string) =>
      Number(new RegExp(`^chat_${name} (.+)$`, 'm').exec(metrics)?.[1]);
    delays.sort((a, b) => a - b);
    const percentile = (part: number) =>
      `${(delays[Math.floor(delays.length * part)] ?? NaN).toFixed(1)} ms`;
    console.table({
      computer: `${cpus()[0]?.model.trim() ?? '?'}, ${process.platform}, Node ${process.version}`,
      connections: clients.length,
      'messages per second': Math.round(delays.length / seconds),
      'half arrive within': percentile(0.5),
      '95 % within': percentile(0.95),
      '99 % within': percentile(0.99),
      'longest stop of the server': `${(metric('event_loop_delay_max_seconds') * 1000).toFixed(0)} ms`,
      'memory of the server': `${(metric('memory_bytes') / 1024 / 1024).toFixed(0)} MB`,
      'still waiting afterwards': metric('waiting_messages'),
    });
    for (const client of clients) client.socket?.terminate();
  } finally {
    child.kill();
    await once(child, 'exit');
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}
