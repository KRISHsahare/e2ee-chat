/** Several clients and the real server in one process. */
import 'fake-indexeddb/auto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { readUnverifiedHeader } from '@e2ee-chat/crypto';
import { openDB } from 'idb';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { WebSocket as NodeWebSocket } from 'ws';
import type { Config } from '../../server/src/config.ts';
import { openDatabase } from '../../server/src/database.ts';
import { type ChatServer, createChatServer } from '../../server/src/server.ts';
import { Api } from '../src/client/api.ts';
import { ChatClient } from '../src/client/chat-client.ts';
import type { Content } from '../src/client/content.ts';
import { type ChatMessage, KeyStore, type Notice } from '../src/client/key-store.ts';

import { enterPassphrase } from './passphrase.ts';

export const ORIGIN = 'http://localhost:5173';

export interface TestUser {
  name: string;
  /** Where this browser stores its data. */
  storage: IDBFactory;
  client: ChatClient;
  /** Asks the server as this user, for what a modified app could do. */
  api: Api;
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
/** Where the server sent a push. */
export const pushes: string[] = [];

/** The only sizes that the server may see. Written down again here, so that a test notices a change. */
export const SIZES = [512, 1024, 2048, 4096, 8192, 16_384, 32_256];

/** Of the encrypted content, without the header, the IV and the tag. */
export function contentSizeOf(payload: Uint8Array): number {
  const { senderId, recipientId, devices, session } = readUnverifiedHeader(new Uint8Array(payload));
  const prekey = session.type === 'handshake' && session.handshake.oneTimePrekeyId !== null ? 4 : 0;
  const start = session.type === 'handshake' ? 3 * 65 + 64 + 4 + 1 + prekey : 16;
  const names = 2 + senderId.length + recipientId.length + (devices ? 32 : 0);
  return payload.length - (1 + 16 + 8 + names + 1 + start + 65 + 8) - 12 - 16;
}

/** Whatever a test sends, all of it has to be padded. */
function checkSizes(): void {
  // The real old app in old-app.manual.ts does not pad.
  if (process.env['OLD_APP']) return;
  const rows = db.prepare('SELECT DISTINCT payload FROM seen').all();
  const sizes = rows
    .map(({ payload }) => payload as Uint8Array)
    // Some tests put bytes into the queue that no app has sent.
    .filter(([version]) => version === 3 || version === 4)
    .map(contentSizeOf);
  expect(sizes.filter((size) => !SIZES.includes(size))).toEqual([]);
}

/** Starts a server for each test and cleans up after it. */
export function startNetwork(config: Partial<Config> = {}): void {
  beforeEach(async () => {
    db = openDatabase(':memory:');
    db.exec(`CREATE TABLE seen (sender INTEGER, recipient INTEGER, payload BLOB);
      CREATE TRIGGER keep AFTER INSERT ON messages
      BEGIN INSERT INTO seen VALUES (NEW.sender_id, NEW.recipient_id, NEW.payload); END;
      -- Tests that put a message into the queue themselves name no device.
      CREATE TRIGGER to_first_device AFTER INSERT ON messages WHEN NEW.device_id IS NULL
      BEGIN UPDATE messages SET device_id =
        (SELECT id FROM devices WHERE user_id = NEW.recipient_id AND is_first = 1)
        WHERE seq = NEW.seq; END`);
    filesPath = mkdtempSync(join(tmpdir(), 'e2ee-chat-web-'));
    // The project "web with several devices" runs the same tests in message format 4.
    const devicesPerUser = Number(process.env['TEST_DEVICES'] ?? 1);
    const options = { devicesPerUser, ...config };
    pushes.length = 0;
    const sendPush = (url: string | URL | Request) => {
      pushes.push(url as string);
      return Promise.resolve(new Response(null, { status: 201 }));
    };
    server = createChatServer({ db, config: options, filesPath, log: () => undefined, sendPush });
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
    try {
      checkSizes();
    } finally {
      db.close();
      rmSync(filesPath, { recursive: true, force: true, maxRetries: 5 });
    }
  });
}

/** Stops the server and starts it again at the same address with other data, as after a restore. */
export async function replaceServer(
  database: DatabaseSync,
  files: string,
  config: Partial<Config> = {},
): Promise<void> {
  const { port } = new URL(serverUrl);
  server.close();
  db.close();
  rmSync(filesPath, { recursive: true, force: true, maxRetries: 5 });
  db = database;
  filesPath = files;
  server = createChatServer({ db, config, filesPath, log: () => undefined });
  server.http.listen(Number(port), '127.0.0.1');
  await once(server.http, 'listening');
}

/** What a test does to the requests of one user, for example refuse them as without a network. */
export type Network = (send: typeof fetch) => typeof fetch;

export async function open(name: string, network?: Network): Promise<TestUser> {
  let cookie = '';
  const user: Omit<TestUser, 'client' | 'api'> = {
    name,
    storage: globalThis.indexedDB,
    errors: [],
    notices: [],
    sockets: [],
    sent: [],
  };
  const request: typeof fetch = async (input, init) => {
    const { body } = init ?? {};
    const text = body instanceof Uint8Array ? Buffer.from(body).toString('latin1') : body;
    user.sent.push(input as string, typeof text === 'string' ? text : '');
    const headers = new Headers(init?.headers);
    headers.set('Origin', ORIGIN);
    headers.set('Cookie', cookie);
    const send = network ? network(fetch) : fetch;
    const response = await send(input, { ...init, headers });
    cookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? cookie;
    return response;
  };
  const client = await ChatClient.open({
    username: name,
    serverUrl,
    reconnectDelayMs: 20,
    retryFilesMs: 50,
    linkPollMs: 10,
    prekeys: { full: 5, low: 2 },
    onError: (error) => user.errors.push(error),
    fetch: request,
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
  const opened = { ...user, client, api: new Api(serverUrl, request) };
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
      all.map(async ({ name, storage }) => [
        ...(await readStore(name, 'outbox', storage)),
        ...(await readStore(name, 'receipts', storage)),
      ]),
    );
    quiet = left + waiting.flat().length === 0 ? quiet + 1 : 0;
    expect(quiet).toBeGreaterThan(2);
  });
}

export async function readStore(
  name: string,
  store: string,
  storage = globalThis.indexedDB,
): Promise<unknown[]> {
  const raw = await openRaw(name, storage);
  const values = (await raw.getAll(store)) as unknown[];
  raw.close();
  return values;
}

/** Only the start of opening looks at the global variable. */
async function openRaw(name: string, storage: IDBFactory) {
  const before = globalThis.indexedDB;
  globalThis.indexedDB = storage;
  const opening = openDB(`e2ee-chat:${name}`);
  globalThis.indexedDB = before;
  return opening;
}

/** Sends any content, as a modified app could. */
export async function sendRaw(user: TestUser, peer: string, content: unknown): Promise<void> {
  const raw = await openRaw(user.name, user.storage);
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
