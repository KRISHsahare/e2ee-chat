/** Runs the server in a process of its own, with an empty database in a temporary folder. */
import { type ChildProcess, fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { createChatServer } from '../src/server.ts';

if (process.send) runServer(process.argv[2] ?? '', Number(process.argv[3]));

function runServer(folder: string, port: number): void {
  // All clients have one address here, and do everything much faster than people do.
  const none = { max: 1e9, windowMs: 60_000 };
  const { rateLimits } = DEFAULT_CONFIG;
  const server = createChatServer({
    db: openDatabase(join(folder, 'chat.db')),
    filesPath: join(folder, 'files'),
    config: {
      rateLimits: {
        ...rateLimits,
        ...{ register: none, login: none, socketMessage: none, connect: none, upload: none },
      },
    },
    log: () => undefined,
  });
  server.http.listen(port, '127.0.0.1', () => {
    process.send?.({ port: (server.http.address() as AddressInfo).port });
  });
  process.on('message', () => {
    globalThis.gc?.();
    process.send?.({ metrics: server.metrics(), heap: process.memoryUsage().heapUsed });
  });
}

export class ServerProcess {
  readonly #folder = mkdtempSync(join(tmpdir(), 'e2ee-chat-load-'));
  #child: ChildProcess | undefined;
  address = '';

  /** Starts it, or starts it again at the same address and with the same data. */
  async start(): Promise<void> {
    const port = this.address.split(':')[1] ?? '0';
    this.#child = fork(fileURLToPath(import.meta.url), [this.#folder, port], {
      execArgv: [...process.execArgv, '--expose-gc'],
    });
    const [started] = (await once(this.#child, 'message')) as [{ port: number }];
    this.address = `127.0.0.1:${String(started.port)}`;
  }

  /** One of the numbers that the server has for its operator. */
  async metric(name: string): Promise<number> {
    const { metrics } = await this.#ask();
    return Number(new RegExp(`^chat_${name} (.+)$`, 'm').exec(metrics)?.[1]);
  }

  /** What is really in use, after everything unneeded was thrown away. */
  async heap(): Promise<number> {
    return (await this.#ask()).heap;
  }

  async #ask() {
    if (!this.#child) throw new Error('Not started');
    this.#child.send('measure');
    return ((await once(this.#child, 'message')) as [{ metrics: string; heap: number }])[0];
  }

  async stop(): Promise<void> {
    if (!this.#child) return;
    this.#child.kill();
    await once(this.#child, 'exit');
    this.#child = undefined;
  }

  async remove(): Promise<void> {
    await this.stop();
    rmSync(this.#folder, { recursive: true, force: true, maxRetries: 5 });
  }
}
