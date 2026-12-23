/** Several clients and the real server in one process. */
import 'fake-indexeddb/auto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDB } from 'idb';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { WebSocket as NodeWebSocket } from 'ws';
import { openDatabase } from '../../server/src/database.ts';
import { type ChatServer, createChatServer } from '../../server/src/server.ts';
import { ChatClient } from '../src/client/chat-client.ts';
import type { Content } from '../src/client/content.ts';
import { type ChatMessage, KeyStore, type Notice } from '../src/client/key-store.ts';

import { enterPassphrase } from './passphrase.ts';

export const ORIGIN = 'http://localhost:5173';

export interface TestUser {
  name: string;
  client: ChatClient;
  errors: Error[];
  notices: Notice[];
  sockets: NodeWebSocket[];
  /** Everything that left this client, as text. */
  sent: string[];
}

export let db: DatabaseSync;
/** Where the server keeps encrypted files. */
export let filesPath: string;
let server: ChatServer;
export let serverUrl: string;
const users: TestUser[] = [];

/** Starts a server for each test and cleans up after it. */
export function startNetwork(): void {
  beforeEach(async () => {
    db = openDatabase(':memory:');
    db.exec(`CREATE TABLE seen (sender INTEGER, recipient INTEGER, payload BLOB);
      CREATE TRIGGER keep AFTER INSERT ON messages
      BEGIN INSERT INTO seen VALUES (NEW.sender_id, NEW.recipient_id, NEW.payload); END`);
    filesPath = mkdtempSync(join(tmpdir(), 'e2ee-chat-web-'));
    server = createChatServer({ db, filesPath, log: () => undefined });
    server.http.listen(0, '127.0.0.1');
    await once(server.http, 'listening');
    serverUrl = `http://127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    const names = new Set(users.map(({ name }) => name));
    await Promise.all(users.splice(0).map(({ client }) => client.close()));
    for (const name of names) await KeyStore.delete(name);
    server.close();
    db.close();
    rmSync(filesPath, { recursive: true, force: true, maxRetries: 5 });
  });
}

/** Stops the server and starts it again at the same address with other data, as after a restore. */
export async function replaceServer(database: DatabaseSync, files: string): Promise<void> {
  const { port } = new URL(serverUrl);
  server.close();
  db.close();
  rmSync(filesPath, { recursive: true, force: true, maxRetries: 5 });
  db = database;
  filesPath = files;
  server = createChatServer({ db, filesPath, log: () => undefined });
  server.http.listen(Number(port), '127.0.0.1');
  await once(server.http, 'listening');
}

export async function open(name: string): Promise<TestUser> {
  let cookie = '';
  const user: Omit<TestUser, 'client'> = { name, errors: [], notices: [], sockets: [], sent: [] };
  const client = await ChatClient.open({
    username: name,
    serverUrl,
    reconnectDelayMs: 20,
    retryFilesMs: 50,
    prekeys: { full: 5, low: 2 },
    onError: (error) => user.errors.push(error),
    fetch: async (input, init) => {
      const { body } = init ?? {};
      const text = body instanceof Uint8Array ? Buffer.from(body).toString('latin1') : body;
      user.sent.push(input as string, typeof text === 'string' ? text : '');
      const headers = new Headers(init?.headers);
      headers.set('Origin', ORIGIN);
      headers.set('Cookie', cookie);
      const response = await fetch(input, { ...init, headers });
      cookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? cookie;
      return response;
    },
    createSocket: (url) => {
      const socket = new NodeWebSocket(url, { headers: { Origin: ORIGIN, Cookie: cookie } });
      const send = socket.send.bind(socket);
      socket.send = (data: string) => {
        user.sent.push(data);
        send(data);
      };
      user.sockets.push(socket);
      return socket as unknown as WebSocket;
    },
  });
  await enterPassphrase(client);
  client.onNotice((notice) => user.notices.push(notice));
  const opened = { ...user, client };
  users.push(opened);
  return opened;
}

export async function connect(user: TestUser): Promise<TestUser> {
  user.client.start();
  await eventually(() => {
    expect(user.client.status).toBe('online');
  });
  return user;
}

export async function online(name: string): Promise<TestUser> {
  const user = await open(name);
  await user.client.signUp();
  return connect(user);
}

export async function reopen(user: TestUser): Promise<TestUser> {
  await user.client.close();
  return connect(await open(user.name));
}

export const eventually = (check: () => unknown) => vi.waitFor(check, { timeout: 5000 });

/** Two users who accepted each other. */
export async function befriend(a: TestUser, b: TestUser): Promise<void> {
  await a.client.addContact(b.name);
  await eventually(async () => {
    expect((await b.client.person(a.name))?.relation).toBe('incoming');
  });
  await b.client.addContact(a.name);
  await eventually(async () => {
    expect((await a.client.person(b.name))?.relation).toBe('accepted');
  });
}

/** Waits until nothing is on its way any more. */
export async function settled(...all: TestUser[]): Promise<void> {
  let quiet = 0;
  await eventually(async () => {
    const left = (db.prepare('SELECT count(*) AS n FROM messages').get() as { n: number }).n;
    const waiting = await Promise.all(
      all.map(async ({ name }) => [
        ...(await readStore(name, 'outbox')),
        ...(await readStore(name, 'receipts')),
      ]),
    );
    quiet = left + waiting.flat().length === 0 ? quiet + 1 : 0;
    expect(quiet).toBeGreaterThan(2);
  });
}

export async function readStore(name: string, store: string): Promise<unknown[]> {
  const raw = await openDB(`e2ee-chat:${name}`);
  const values = (await raw.getAll(store)) as unknown[];
  raw.close();
  return values;
}

/** Sends any content, as a modified app could. */
export async function sendRaw(user: TestUser, peer: string, content: unknown): Promise<void> {
  const raw = await openDB(`e2ee-chat:${user.name}`);
  await raw.add('outbox', { peer, content: content as Content, payload: null, messageSeq: null });
  raw.close();
  await user.client.changeSettings({}); // Looks at the outbox again.
}

/** The messages of a chat, without the notes about what happened in it. */
export const messagesOf = async ({ client }: TestUser, chat: string) =>
  (await client.messages(chat, 1000)).filter(({ status }) => status !== 'event');
export const textsOf = async (user: TestUser, chat: string) =>
  (await messagesOf(user, chat)).map(({ text }) => text);

/** Waits for a message with this text, and returns it. */
export async function messageWith(
  user: TestUser,
  chat: string,
  text: string,
): Promise<ChatMessage & { id: string }> {
  return vi.waitFor(
    async () => {
      const found = (await messagesOf(user, chat)).find((message) => message.text === text);
      if (!found?.id) throw new Error(`${user.name} does not have "${text}"`);
      return { ...found, id: found.id };
    },
    { timeout: 5000 },
  );
}
