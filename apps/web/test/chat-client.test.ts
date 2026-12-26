/** Runs the web client against the real server, with IndexedDB and cookies provided for Node.js. */
import 'fake-indexeddb/auto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import {
  deriveSharedSecret,
  exportPublicKey,
  generateEcdhKeyPair,
  sealMessage,
  startRatchet,
} from '@e2ee-chat/crypto';
import { deleteDB, openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket as NodeWebSocket } from 'ws';
import { openDatabase } from '../../server/src/database.ts';
import { type ChatServer, createChatServer } from '../../server/src/server.ts';
import { ChatClient, type ChatClientOptions } from '../src/client/chat-client.ts';
import { IdentityChangedError, TakenOverError } from '../src/client/errors.ts';
import type { ChatMessage, MessageStatus, Session } from '../src/client/key-store.ts';
import { KeyStore, UPGRADES } from '../src/client/key-store.ts';

import { itPlain, enterPassphrase } from './passphrase.ts';

const ORIGIN = 'http://localhost:5173';

let db: DatabaseSync;
let server: ChatServer;
let serverUrl: string;
const users: TestUser[] = [];

beforeEach(async () => {
  db = openDatabase(':memory:');
  server = createChatServer({ db, log: () => undefined });
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  serverUrl = `http://127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;
});

afterEach(async () => {
  vi.restoreAllMocks();
  const names = new Set(users.map((user) => user.client.username));
  await Promise.all(users.splice(0).map((user) => user.client.close()));
  for (const name of names) await KeyStore.delete(name);
  server.close();
  db.close();
});

interface TestUser {
  client: ChatClient;
  errors: Error[];
  /** Every WebSocket this client opened. */
  sockets: NodeWebSocket[];
  /** Bodies of all HTTP requests. */
  requests: string[];
}

/** Opens a client, acting as the browser would: adding the origin and keeping the cookie. */
async function open(username: string, options: Partial<ChatClientOptions> = {}): Promise<TestUser> {
  let cookie = '';
  const sockets: NodeWebSocket[] = [];
  const errors: Error[] = [];
  const requests: string[] = [];
  const client = await ChatClient.open({
    username,
    serverUrl,
    reconnectDelayMs: 20,
    onError: (error) => errors.push(error),
    fetch: async (input, init) => {
      if (typeof init?.body === 'string') requests.push(init.body);
      const headers = new Headers(init?.headers);
      headers.set('Origin', ORIGIN);
      headers.set('Cookie', cookie);
      const response = await fetch(input, { ...init, headers });
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      return response;
    },
    createSocket: (url) => {
      const socket = new NodeWebSocket(url, { headers: { Origin: ORIGIN, Cookie: cookie } });
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
    ...options,
  });
  await enterPassphrase(client);
  const user = { client, errors, requests, sockets };
  users.push(user);
  return user;
}

async function signUp(
  username: string,
  options: Partial<ChatClientOptions> = {},
): Promise<TestUser> {
  const user = await open(username, options);
  await user.client.signUp();
  return user;
}

async function online(
  username: string,
  options: Partial<ChatClientOptions> = {},
): Promise<TestUser> {
  const user = await signUp(username, options);
  await connect(user);
  return user;
}

/** Opens a user's saved data again, as after closing and reopening the page. */
async function reopen(user: TestUser): Promise<TestUser> {
  await user.client.close();
  const reopened = await open(user.client.username);
  await connect(reopened);
  return reopened;
}

async function connect(user: TestUser): Promise<void> {
  user.client.start();
  await isOnline(user);
}

const isOnline = (user: TestUser) =>
  vi.waitFor(() => {
    expect(user.client.status).toBe('online');
  });

const allMessages = async ({ client }: TestUser): Promise<ChatMessage[]> => {
  const lists = await Promise.all(
    (await client.conversations()).map(({ peer }) => client.messages(peer, 1000)),
  );
  return lists.flat().sort((a, b) => a.seq - b.seq);
};
const texts = async (user: TestUser, status: MessageStatus) =>
  (await allMessages(user)).filter((m) => m.status === status).map(({ text }) => text);

/** Waits until a user has received exactly these messages, in this order. */
const received = (user: TestUser, expected: string[]) =>
  vi.waitFor(
    async () => {
      expect(await texts(user, 'received')).toEqual(expected);
    },
    { timeout: 5000 },
  );
/** Waits until everything a user sent has been delivered. */
const allDelivered = (user: TestUser) =>
  vi.waitFor(
    async () => {
      const sent = (await allMessages(user)).filter(({ status }) => status !== 'received');
      expect(sent.map(({ status }) => status)).toEqual(sent.map(() => 'delivered'));
    },
    { timeout: 5000 },
  );
const messagesExist = (count: number) =>
  vi.waitFor(() => {
    expect(queueLength()).toBe(count);
  });
const queueLength = () =>
  (db.prepare('SELECT count(*) AS n FROM messages').get() as { n: number }).n;

async function readStore<T>(username: string, store: string): Promise<T[]> {
  const raw = await openDB(`e2ee-chat:${username}`);
  const values = (await raw.getAll(store)) as T[];
  raw.close();
  return values;
}
const sessions = (username: string) => readStore<Session>(username, 'sessions');
const prekeyIds = async (username: string) =>
  (await readStore<{ keyId: number }>(username, 'oneTimePrekeys')).map(({ keyId }) => keyId);

function privateKeysIn(value: unknown): CryptoKey[] {
  if (value instanceof CryptoKey) return value.type === 'public' ? [] : [value];
  if (ArrayBuffer.isView(value) || typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(privateKeysIn);
}

describe('sign-up', () => {
  it('stores every private key as non-extractable and uploads public keys only', async () => {
    const alice = await signUp('alice');
    const [account] = await readStore<object>('alice', 'account');
    const prekeys = await readStore<object>('alice', 'oneTimePrekeys');
    expect(privateKeysIn(account)).toHaveLength(3);
    expect(privateKeysIn(prekeys)).toHaveLength(50);
    for (const key of privateKeysIn([account, prekeys])) {
      expect(key.extractable).toBe(false);
      await expect(crypto.subtle.exportKey('jwk', key)).rejects.toThrow();
    }

    const registration = JSON.parse(alice.requests[0] ?? '') as Record<string, unknown>;
    expect(Object.keys(registration).sort()).toEqual([
      'identityKey',
      'identityKeySignature',
      'oneTimePrekeys',
      'signedPrekey',
      'signingKey',
      'username',
    ]);
    expect(await alice.client.hasAccount()).toBe(true);
  });

  it('forgets the new keys when the username is taken', async () => {
    const first = await signUp('alice');
    await first.client.close();
    await KeyStore.delete('alice'); // Now this is a different device.
    const other = await open('alice');
    await expect(other.client.signUp()).rejects.toMatchObject({ code: 'username_taken' });
    expect(await other.client.hasAccount()).toBe(false);
    expect(await readStore('alice', 'oneTimePrekeys')).toEqual([]);
  });

  it('continues with the same keys when the reply was lost', async () => {
    const realFetch = fetch;
    const alice = await open('alice', {
      fetch: async (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set('Origin', ORIGIN);
        await realFetch(input, { ...init, headers });
        throw new TypeError('Connection lost');
      },
    });
    await expect(alice.client.signUp()).rejects.toThrow('Connection lost');
    expect(await alice.client.hasAccount()).toBe(false);
    await alice.client.close();

    const retry = await open('alice');
    await retry.client.signUp();
    expect(await retry.client.hasAccount()).toBe(true);
  });
});

describe('messages through the real server', () => {
  it('are delivered in both directions, and the server only sees ciphertext', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    db.exec(`CREATE TABLE seen (payload BLOB);
      CREATE TRIGGER keep AFTER INSERT ON messages
      BEGIN INSERT INTO seen VALUES (NEW.payload); END`);

    await alice.client.send('bob', 'Hello Bob');
    await received(bob, ['Hello Bob']);
    await allDelivered(alice);
    await bob.client.send('alice', 'Hello Alice');
    await received(alice, ['Hello Alice']);
    await alice.client.send('bob', 'How are you?');
    await received(bob, ['Hello Bob', 'How are you?']);
    await Promise.all([allDelivered(alice), allDelivered(bob)]);
    await messagesExist(0);

    // Three messages and their receipts.
    const seen = db.prepare('SELECT payload FROM seen').all() as { payload: Uint8Array }[];
    expect(seen.length).toBeGreaterThanOrEqual(6);
    for (const { payload } of seen) {
      expect(Buffer.from(payload).toString('latin1')).not.toMatch(/Hello|How|text|receipt/);
    }

    // Both used one session, and stopped sending the handshake once it was confirmed.
    const [ofAlice, ofBob] = [await sessions('alice'), await sessions('bob')];
    expect(ofAlice).toHaveLength(1);
    expect(ofBob.map(({ id }) => id)).toEqual(ofAlice.map(({ id }) => id));
    expect(ofAlice[0]?.handshake).toBeNull();
    expect((await alice.client.messages('bob')).map((m) => [m.status, m.text])).toEqual([
      ['delivered', 'Hello Bob'],
      ['received', 'Hello Alice'],
      ['delivered', 'How are you?'],
    ]);
    expect([...alice.errors, ...bob.errors]).toEqual([]);
  });

  it('decrypt when the recipient was offline, even after a restart', async () => {
    const bob = await signUp('bob');
    await bob.client.close();
    const alice = await online('alice');
    await alice.client.send('bob', 'First');
    await alice.client.send('bob', 'Second');
    await messagesExist(2);
    await vi.waitFor(async () => {
      expect(await texts(alice, 'sent')).toEqual(['First', 'Second']);
    });
    await alice.client.close(); // Alice does not need to be there either.

    const bobAgain = await reopen(bob);
    await received(bobAgain, ['First', 'Second']);
    await bobAgain.client.send('alice', 'Got them');
    const aliceAgain = await reopen(alice);
    await received(aliceAgain, ['Got them']);
    await Promise.all([allDelivered(aliceAgain), allDelivered(bobAgain)]);
  });

  it('keep their order when sent at the same time, in one session', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    const sent = Array.from({ length: 20 }, (_, index) => `Message ${String(index)}`);
    await Promise.all(sent.map((text) => alice.client.send('bob', text)));
    await received(bob, sent);
    expect(await sessions('alice')).toHaveLength(1);
  });

  it('are saved once when the server delivers them twice', async () => {
    const [alice, bob] = [await online('alice'), await signUp('bob')];
    await alice.client.send('bob', 'Only once');
    await messagesExist(1);
    db.exec(`INSERT INTO messages (id, sender_id, recipient_id, device_id, payload, queued_at)
      SELECT '00000000-0000-4000-8000-000000000000', sender_id, recipient_id, device_id, payload, queued_at
      FROM messages`);
    await connect(bob);
    await allDelivered(alice);
    await messagesExist(0);
    await received(bob, ['Only once']);
  });

  it('are refused at once when too long or for oneself', async () => {
    const alice = await online('alice');
    await signUp('bob');
    await expect(alice.client.send('bob', 'x'.repeat(32_000))).rejects.toThrow('too long');
    await expect(alice.client.send('alice', 'hi')).rejects.toThrow('yourself');
    await alice.client.send('bob', 'x'.repeat(30_975)); // Fits, including the handshake.
    await messagesExist(1);
  });

  it('are marked as failed for an unknown user, without blocking others', async () => {
    const alice = await online('alice');
    await signUp('bob');
    await alice.client.send('nobody', 'hi');
    await alice.client.send('bob', 'hi');
    await messagesExist(1);
    expect(await alice.client.messages('nobody')).toMatchObject([
      { status: 'failed', problem: 'unknown_user' },
    ]);
  });

  it('count as unread until the conversation is opened', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await alice.client.send('bob', 'One');
    await alice.client.send('bob', 'Two');
    await received(bob, ['One', 'Two']);
    const [conversation] = await bob.client.conversations();
    expect(conversation).toMatchObject({ peer: 'alice', unread: 2, lastMessage: { text: 'Two' } });
    await bob.client.markRead('alice');
    expect((await bob.client.conversations())[0]?.unread).toBe(0);
    expect((await alice.client.conversations())[0]?.unread).toBe(0);
    expect((await bob.client.messages('alice', 1)).map(({ text }) => text)).toEqual(['Two']);
  });
});

describe('reconnecting', () => {
  it('sends messages written while offline, once, after a restart too', async () => {
    const [alice, bob] = [await signUp('alice'), await online('bob')];
    await alice.client.send('bob', 'Written offline');
    expect(await texts(alice, 'sending')).toEqual(['Written offline']);
    const aliceAgain = await reopen(alice);
    await received(bob, ['Written offline']);
    await allDelivered(aliceAgain);
  });

  it('neither loses nor repeats messages when connections keep breaking', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    const fromAlice = Array.from({ length: 30 }, (_, index) => `A${String(index)}`);
    const fromBob = Array.from({ length: 30 }, (_, index) => `B${String(index)}`);
    const finished = new AbortController();
    const breakConnections = (async () => {
      while (!finished.signal.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 15 + Math.random() * 40));
        const user = Math.random() < 0.5 ? alice : bob;
        user.sockets.at(-1)?.terminate();
      }
    })();
    for (const index of fromAlice.keys()) {
      await alice.client.send('bob', fromAlice[index] ?? '');
      await bob.client.send('alice', fromBob[index] ?? '');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    finished.abort();
    await breakConnections;
    expect(alice.sockets.length + bob.sockets.length).toBeGreaterThan(6);

    await Promise.all([received(bob, fromAlice), received(alice, fromBob)]);
    await Promise.all([allDelivered(alice), allDelivered(bob)]);
    await messagesExist(0);
    expect([...alice.errors, ...bob.errors]).toEqual([]);
  }, 20_000);

  it('repeats the same encrypted message when the confirmation is lost', async () => {
    const [alice, bob] = [await online('alice'), await signUp('bob')];
    const socket = alice.sockets.at(-1);
    if (!socket) throw new Error('No socket');
    // The server saves the message, but the connection breaks before Alice hears about it.
    const emit = socket.emit.bind(socket);
    vi.spyOn(socket, 'emit').mockImplementation((event: string | symbol, ...values: unknown[]) => {
      if (event === 'message' && String(values[0]).includes('"queued"')) {
        socket.terminate();
        return true;
      }
      return emit(event, ...values);
    });
    await alice.client.send('bob', 'Sent twice, shown once');
    await messagesExist(2);
    const payloads = db.prepare('SELECT payload FROM messages').all() as { payload: Uint8Array }[];
    expect(payloads[0]?.payload).toEqual(payloads[1]?.payload);

    await connect(bob);
    await allDelivered(alice);
    await messagesExist(0);
    await received(bob, ['Sent twice, shown once']);
  });

  it('logs in again when the session has ended', async () => {
    const alice = await online('alice');
    db.exec('DELETE FROM sessions');
    alice.sockets.at(-1)?.terminate();
    await vi.waitFor(() => {
      expect(db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 1 });
      expect(alice.client.status).toBe('online');
    });
  });

  it('stops when the server does not know the account', async () => {
    const alice = await signUp('alice');
    // The server has no way to delete an account, so this imitates one that is gone.
    db.exec("DELETE FROM sessions; UPDATE users SET username = 'someone_else'");
    alice.client.start();
    await vi.waitFor(() => {
      expect(alice.client.status).toBe('refused');
    });
  });
});

describe('ratchet state', () => {
  it('continues after reloads, with new keys each time', async () => {
    let [alice, bob] = [await online('alice'), await online('bob')];
    const [fromAlice, fromBob]: [string[], string[]] = [[], []];
    const rootKeys = new Set<string>();
    for (let round = 0; round < 4; round++) {
      fromAlice.push(`A${String(round)}`);
      await alice.client.send('bob', `A${String(round)}`);
      await received(bob, fromAlice);
      bob = await reopen(bob);
      fromBob.push(`B${String(round)}`);
      await bob.client.send('alice', `B${String(round)}`);
      await received(alice, fromBob);
      alice = await reopen(alice);
      rootKeys.add(String((await sessions('alice'))[0]?.ratchet.rootKey));
    }
    await Promise.all([allDelivered(alice), allDelivered(bob)]);
    expect(rootKeys.size).toBe(4);
    expect([...alice.errors, ...bob.errors]).toEqual([]);

    const keys = privateKeysIn(await sessions('alice'));
    expect(keys.length).toBeGreaterThanOrEqual(3);
    for (const key of keys) expect(key.extractable).toBe(false);
  });

  it('is not saved without its message, so a failed save can be repeated', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await alice.client.send('bob', 'First');
    await received(bob, ['First']);
    await allDelivered(alice);
    await messagesExist(0);

    const before = await sessions('bob');
    vi.spyOn(KeyStore.prototype, 'saveReceived').mockRejectedValueOnce(new Error('Disk full'));
    await alice.client.send('bob', 'Second');
    await vi.waitFor(() => {
      expect(bob.errors.map(({ message }) => message)).toEqual(['Disk full']);
    });
    expect(await sessions('bob')).toEqual(before);
    expect(queueLength()).toBe(1);
    await received(await reopen(bob), ['First', 'Second']);
  });

  it('is not changed by a forged message', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await alice.client.send('bob', 'One');
    await received(bob, ['One']);
    await allDelivered(alice);
    await bob.client.close();
    const before = await sessions('bob');

    await alice.client.send('bob', 'Forged');
    await messagesExist(1);
    const { payload } = db.prepare('SELECT payload FROM messages').get() as { payload: Uint8Array };
    payload[payload.length - 1] = (payload[payload.length - 1] ?? 0) ^ 1;
    db.prepare('UPDATE messages SET payload = ?').run(payload);
    const bobAgain = await reopen(bob);
    await vi.waitFor(async () => {
      expect(await texts(bobAgain, 'unreadable')).toHaveLength(1);
    });
    expect(await sessions('bob')).toEqual(before);

    await alice.client.send('bob', 'Two');
    await received(bobAgain, ['One', 'Two']);
  });

  it('is not disturbed when the server repeats every old message', async () => {
    db.exec(`CREATE TABLE seen AS SELECT * FROM messages;
      CREATE TRIGGER keep AFTER INSERT ON messages
      BEGIN INSERT INTO seen SELECT * FROM messages WHERE id = NEW.id; END`);
    const [alice, bob] = [await online('alice'), await online('bob')];
    for (const text of ['1', '2', '3']) {
      await alice.client.send('bob', text);
      await bob.client.send('alice', text);
      await Promise.all([allDelivered(alice), allDelivered(bob)]);
    }
    await messagesExist(0);
    await Promise.all([alice.client.close(), bob.client.close()]);

    // Texts and receipts, most of them from chains that ended long ago.
    db.exec(`DROP TRIGGER keep;
      INSERT INTO messages (id, sender_id, recipient_id, device_id, payload, queued_at)
      SELECT '00000000' || substr(id, 9), sender_id, recipient_id, device_id, payload, queued_at FROM seen`);
    expect(queueLength()).toBeGreaterThanOrEqual(8);
    const [aliceAgain, bobAgain] = [await reopen(alice), await reopen(bob)];
    await messagesExist(0);
    expect([...aliceAgain.errors, ...bobAgain.errors]).toEqual([]);
    await received(aliceAgain, ['1', '2', '3']);
    await received(bobAgain, ['1', '2', '3']);
  });

  it('can only be used by the tab that opened it last', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await alice.client.send('bob', 'From the first tab');
    await allDelivered(alice);
    await messagesExist(0);

    // The first tab is not closed properly. It still has its connection and an open database.
    const second = await open('alice');
    const before = await sessions('alice');
    await expect(alice.client.send('bob', 'Too late')).rejects.toThrow(TakenOverError);
    await bob.client.send('alice', 'Who gets this?');
    await vi.waitFor(() => {
      expect(alice.errors.map(({ name }) => name)).toContain('TakenOverError');
      expect(alice.client.status).toBe('offline');
    });
    expect(await sessions('alice')).toEqual(before);

    await second.client.logIn();
    await connect(second);
    await received(second, ['Who gets this?']);
    await second.client.send('bob', 'From the second tab');
    await received(bob, ['From the first tab', 'From the second tab']);
    await Promise.all([allDelivered(second), allDelivered(bob)]);
    expect([...second.errors, ...bob.errors]).toEqual([]);
  });

  itPlain('starts again after an upgrade from the version without a ratchet', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await alice.client.send('bob', 'Old');
    await received(bob, ['Old']);
    await allDelivered(alice);
    await alice.client.send('bob', 'Last one before');
    await allDelivered(alice);
    await Promise.all([alice.client.close(), bob.client.close()]);
    await downgrade('alice');
    await downgrade('bob');

    const [aliceAgain, bobAgain] = [await reopen(alice), await reopen(bob)];
    await received(bobAgain, ['Old', 'Last one before', 'Waiting since before']);
    await bobAgain.client.send('alice', 'New');
    await received(aliceAgain, ['Waiting since before', 'New']);
    await Promise.all([allDelivered(aliceAgain), allDelivered(bobAgain)]);
    expect([...aliceAgain.errors, ...bobAgain.errors]).toEqual([]);
  });
});

describe('a newer version of the local database', () => {
  const emptyStep = () => undefined;
  beforeEach(() => UPGRADES.push(emptyStep));
  afterEach(() => UPGRADES.splice(UPGRADES.indexOf(emptyStep), 1));

  it('opens with the account, sessions and history of the version before', async () => {
    UPGRADES.pop();
    const [alice, bob] = [await online('alice'), await online('bob')];
    await alice.client.send('bob', 'Before');
    await received(bob, ['Before']);
    await allDelivered(alice);
    const before = await sessions('alice');
    await alice.client.close();

    UPGRADES.push(emptyStep);
    const aliceAgain = await open('alice');
    expect(await sessions('alice')).toEqual(before);
    await connect(aliceAgain);
    await aliceAgain.client.send('bob', 'After');
    await received(bob, ['Before', 'After']);
    await allDelivered(aliceAgain);
    expect([...aliceAgain.errors, ...bob.errors]).toEqual([]);
  });

  it('opens while an old tab still uses the account, and stops that tab', async () => {
    UPGRADES.pop();
    const old = await signUp('alice');
    UPGRADES.push(emptyStep);
    const current = await open('alice');
    expect(await current.client.hasAccount()).toBe(true);
    await expect(old.client.send('bob', 'x')).rejects.toThrow(TakenOverError);
  });
});

/** Rebuilds a user's data as version 1 stored it, with one encrypted message still to be sent. */
async function downgrade(username: string): Promise<void> {
  const name = `e2ee-chat:${username}`;
  const peer = username === 'alice' ? 'bob' : 'alice';
  const current = await openDB(name);
  const plain = ['oneTimePrekeys', 'contacts', 'messages', 'conversations'];
  const values = new Map<string, unknown[]>();
  for (const store of plain) values.set(store, await current.getAll(store));
  const account: unknown = await current.get('account', 'account');
  current.close();
  await deleteDB(name);

  const old = await openDB(name, 1, {
    upgrade(database) {
      database.createObjectStore('account');
      database.createObjectStore('oneTimePrekeys', { keyPath: 'keyId' });
      database.createObjectStore('contacts', { keyPath: 'username' });
      database
        .createObjectStore('sessions', { keyPath: ['peer', 'id'] })
        .createIndex('byPeer', 'peer');
      const messages = database.createObjectStore('messages', {
        keyPath: 'seq',
        autoIncrement: true,
      });
      messages.createIndex('byPeer', ['peer', 'seq']);
      messages.createIndex('byId', ['peer', 'id'], { unique: true });
      database.createObjectStore('conversations', { keyPath: 'peer' });
      database.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
      database.createObjectStore('receipts', { keyPath: ['peer', 'id'] });
    },
  });
  await old.put('account', account, 'account');
  for (const store of plain)
    for (const value of values.get(store) ?? []) await old.put(store, value);
  await old.put('sessions', { peer, id: '00', messageKey: 'old', handshake: null });
  const text = 'Waiting since before';
  const seq = await old.put('messages', {
    peer,
    id: 'ff',
    status: 'sending',
    text,
    sentAt: Date.now(),
    problem: null,
  });
  await old.put('outbox', {
    peer,
    content: { type: 'text', text },
    payload: new Uint8Array([2]),
    messageSeq: seq,
  });
  old.close();
}

it('a failed message can be sent again, once', async () => {
  const alice = await online('alice');
  await alice.client.send('bob', 'Too early');
  await vi.waitFor(async () => {
    expect(await allMessages(alice)).toMatchObject([{ status: 'failed', problem: 'unknown_user' }]);
  });
  const bob = await online('bob');
  const seq = (await allMessages(alice))[0]?.seq ?? NaN;
  await Promise.all([alice.client.sendAgain('bob', seq), alice.client.sendAgain('bob', seq)]);
  await received(bob, ['Too early']);
  await allDelivered(alice);
  expect(await allMessages(alice)).toHaveLength(1);
  // A message that did not fail is left alone.
  await alice.client.sendAgain('bob', (await allMessages(alice))[0]?.seq ?? NaN);
  expect(await allMessages(alice)).toMatchObject([{ status: 'delivered' }]);
});

describe('deleting a conversation', () => {
  it('removes its messages only, and the chat goes on with the same keys', async () => {
    const [alice, bob, carol] = [await online('alice'), await online('bob'), await online('carol')];
    await alice.client.send('bob', 'One');
    await allDelivered(alice);
    await bob.client.send('alice', 'Two');
    await carol.client.send('alice', 'Keep me');
    await vi.waitFor(async () => {
      expect(await alice.client.conversations()).toHaveLength(2);
    });
    await alice.client.markVerified('bob');
    const contact = await alice.client.contact('bob');

    await alice.client.deleteConversation('bob');
    expect(await alice.client.messages('bob')).toEqual([]);
    expect((await alice.client.conversations()).map(({ peer }) => peer)).toEqual(['carol']);
    expect(await alice.client.contact('bob')).toEqual(contact);

    await bob.client.send('alice', 'Three');
    await vi.waitFor(async () => {
      expect(await alice.client.messages('bob')).toMatchObject([{ text: 'Three' }]);
    });
    expect(alice.errors).toEqual([]);
  });

  it('does not send what was still waiting, and drops repeats by the server', async () => {
    const [alice, bob] = [await online('alice'), await signUp('bob')];
    await alice.client.send('bob', 'Repeated');
    await messagesExist(1);
    const row = db.prepare('SELECT * FROM messages').get() ?? {};
    await connect(bob);
    await received(bob, ['Repeated']);
    await allDelivered(alice);
    await bob.client.close();
    const offline = await open('bob');
    await offline.client.send('alice', 'Never sent');
    await offline.client.deleteConversation('alice');

    db.prepare(
      `INSERT INTO messages (id, sender_id, recipient_id, device_id, payload, queued_at)
       VALUES (:id, :sender_id, :recipient_id, :device_id, :payload, :queued_at)`,
    ).run({
      id: row['id'] ?? null,
      sender_id: row['sender_id'] ?? null,
      recipient_id: row['recipient_id'] ?? null,
      device_id: row['device_id'] ?? null,
      payload: row['payload'] ?? null,
      queued_at: row['queued_at'] ?? null,
    });
    await connect(offline);
    await alice.client.send('bob', 'New');
    await received(offline, ['New']);
    expect(await allMessages(offline)).toHaveLength(1);
    expect(await texts(alice, 'received')).toEqual([]);
    expect(offline.errors).toEqual([]);
  });
});

it('changes are reported for the conversation they belong to', async () => {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await online('carol');
  await bob.client.send('alice', 'Hi');
  await received(alice, ['Hi']);
  const [ofBob, ofCarol] = [alice.client.revisionOf('bob'), alice.client.revisionOf('carol')];
  await alice.client.send('carol', 'Hello');
  await vi.waitFor(async () => {
    expect(await alice.client.messages('carol')).toMatchObject([{ status: 'delivered' }]);
  });
  expect(alice.client.revisionOf('bob')).toBe(ofBob);
  expect(alice.client.revisionOf('carol')).toBeGreaterThan(ofCarol);
});

it('the newest messages are returned, however many there are', async () => {
  const alice = await signUp('alice');
  for (const text of ['1', '2', '3', '4']) await alice.client.send('bob', text);
  await alice.client.send('carol', 'x');
  const newest = async (limit: number) =>
    (await alice.client.messages('bob', limit)).map(({ text }) => text).join('');
  expect([await newest(1), await newest(3), await newest(4), await newest(9)]).toEqual([
    '4',
    '234',
    '1234',
    '1234',
  ]);
  expect(await alice.client.messages('dave')).toEqual([]);
});

it('data is stored under the names of the first release, or accounts would be lost', async () => {
  await signUp('alice');
  const names = (await indexedDB.databases()).map(({ name }) => name);
  expect(names).toContain('e2ee-chat:alice');
});

describe('safety numbers', () => {
  /** Alice and Bob have talked, and Alice has verified Bob. */
  async function verifiedChat() {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await alice.client.send('bob', 'Hi');
    await allDelivered(alice);
    await bob.client.send('alice', 'Hello');
    await allDelivered(bob);
    await alice.client.markVerified('bob');
    return { alice, bob };
  }

  /** The dishonest server answers for Bob with Mallory's keys. */
  async function swapKeys(): Promise<void> {
    await signUp('mallory');
    db.exec("UPDATE users SET username = 'old_bob' WHERE username = 'bob'");
    db.exec("UPDATE users SET username = 'bob' WHERE username = 'mallory'");
  }

  it('are the same on both screens, and the verified mark survives a reload', async () => {
    const { alice, bob } = await verifiedChat();
    const ofAlice = await alice.client.contact('bob');
    const ofBob = await bob.client.contact('alice');
    expect(ofAlice?.safetyNumber).toMatch(/^\d{60}$/);
    expect(ofBob?.safetyNumber).toBe(ofAlice?.safetyNumber);
    expect([ofAlice?.isVerified, ofBob?.isVerified]).toEqual([true, false]);

    // More messages do not reset it either.
    const aliceAgain = await reopen(alice);
    await bob.client.send('alice', 'More');
    await received(aliceAgain, ['Hello', 'More']);
    expect(await aliceAgain.client.contact('bob')).toEqual(ofAlice);
    expect(await aliceAgain.client.contact('stranger')).toBeUndefined();

    await aliceAgain.client.markVerified('bob', false);
    expect(await aliceAgain.client.contact('bob')).toEqual({
      ...ofAlice,
      isVerified: false,
      verifiedAt: null,
    });
  });

  it('a changed key blocks sending until the user accepts it', async () => {
    const { alice, bob } = await verifiedChat();
    const before = await alice.client.contact('bob');
    await bob.client.close();
    await swapKeys();

    // Mallory writes to Alice as Bob, with keys that are correctly signed.
    const mallory = users.find(({ client }) => client.username === 'mallory');
    if (!mallory) throw new Error('No Mallory');
    await mallory.client.close();
    await KeyStore.delete('bob');
    await renameStore('mallory', 'bob');
    const fakeBob = await open('bob');
    await connect(fakeBob);
    await fakeBob.client.send('alice', 'Trust me');

    await vi.waitFor(async () => {
      expect(await alice.client.contact('bob')).toMatchObject({
        isVerified: false,
        hasNewKeys: true,
      });
    });
    expect(await texts(alice, 'received')).toEqual(['Hello']);
    const blocked = await alice.client.contact('bob');
    expect(blocked?.safetyNumber).not.toBe(before?.safetyNumber);

    const sent = await allMessages(alice);
    await expect(alice.client.send('bob', 'Secret')).rejects.toThrow(IdentityChangedError);
    await alice.client.markVerified('bob'); // Has no effect before accepting.
    const verified = (await alice.client.securityEvents()).filter(
      ({ kind }) => kind === 'verified',
    );
    expect(verified, 'only the first time, which was saved').toHaveLength(1);
    const aliceAgain = await reopen(alice);
    await expect(aliceAgain.client.send('bob', 'Secret')).rejects.toThrow(IdentityChangedError);
    expect(await allMessages(aliceAgain)).toEqual(sent);
    expect(await aliceAgain.client.contact('bob')).toEqual(blocked);

    await aliceAgain.client.acceptNewKeys('bob');
    expect(await aliceAgain.client.contact('bob')).toEqual({
      ...blocked,
      hasNewKeys: false,
      wasVerified: false,
    });
    await aliceAgain.client.send('bob', 'Accepted');
    await received(fakeBob, ['Accepted']);
    await fakeBob.client.send('alice', 'Thanks');
    await received(aliceAgain, ['Hello', 'Thanks']);
  });

  itPlain('a message written for the old keys is never encrypted for the new ones', async () => {
    const { alice } = await verifiedChat();
    await alice.client.close();
    await swapKeys();

    const offline = await open('alice');
    await offline.client.send('bob', 'For the real Bob');
    await offline.client.close();
    // The page closes right after the change is noticed, before the outbox runs again.
    const store = await KeyStore.open('alice');
    const mallory = await KeyStore.open('mallory');
    const newIdentity = (await mallory.account())?.identity;
    mallory.close();
    if (!newIdentity) throw new Error('No identity');
    await store.blockChangedIdentity('bob', newIdentity);
    await store.acceptNewIdentity('bob');
    store.close();

    const aliceAgain = await open('alice');
    await connect(aliceAgain);
    await vi.waitFor(async () => {
      expect(await texts(aliceAgain, 'sending')).toEqual([]);
    });
    expect(await texts(aliceAgain, 'failed')).toEqual(['For the real Bob']);
    expect(queueLength()).toBe(0);
  });

  it('a message that was waiting when the key changed is not sent', async () => {
    const { alice } = await verifiedChat();
    await alice.client.close();
    await swapKeys();
    const raw = await openDB('e2ee-chat:alice');
    await raw.clear('sessions'); // So that Alice has to ask the server for Bob's keys.
    raw.close();

    const offline = await open('alice');
    await offline.client.send('bob', 'One');
    await offline.client.send('bob', 'Two');
    await connect(offline);
    await vi.waitFor(async () => {
      expect(await texts(offline, 'failed')).toEqual(['One', 'Two']);
    });
    expect(queueLength()).toBe(0);
    expect(await offline.client.contact('bob')).toMatchObject({
      isVerified: false,
      hasNewKeys: true,
    });
  });
});

/** Gives one user's local data to another name. */
async function renameStore(from: string, to: string): Promise<void> {
  const source = await openDB(`e2ee-chat:${from}`);
  const account: unknown = await source.get('account', 'account');
  const prekeys = (await source.getAll('oneTimePrekeys')) as unknown[];
  source.close();
  (await KeyStore.open(to)).close();
  const target = await openDB(`e2ee-chat:${to}`);
  await target.put('account', account, 'account');
  for (const prekey of prekeys) await target.put('oneTimePrekeys', prekey);
  target.close();
}

describe('one-time prekeys', () => {
  const available = () =>
    (
      db
        .prepare(
          `SELECT count(*) AS n FROM one_time_prekeys JOIN devices ON devices.id = device_id
             JOIN users ON users.id = user_id
           WHERE username = 'bob' AND issued = 0`,
        )
        .get() as { n: number }
    ).n;
  const usedUp = () => {
    db.exec('UPDATE one_time_prekeys SET issued = 1');
  };

  it('are deleted after use, and more are uploaded when they run low', async () => {
    const bob = await online('bob', { prekeys: { full: 4, low: 3 } });
    expect(await prekeyIds('bob')).toEqual([1, 2, 3, 4]);

    const alice = await online('alice');
    await alice.client.send('bob', 'One');
    await alice.client.send('bob', 'Two');
    await received(bob, ['One', 'Two']);
    expect(await prekeyIds('bob')).toEqual([2, 3, 4]);
    expect(available()).toBe(3);

    // Bob drops below 3 now, so he goes back up to 4. IDs are never used again.
    const carol = await online('carol');
    await carol.client.send('bob', 'Three');
    await received(bob, ['One', 'Two', 'Three']);
    await vi.waitFor(() => {
      expect(available()).toBe(4);
    });
    expect(await prekeyIds('bob')).toEqual([3, 4, 5, 6]);
  });

  it('are replaced while online when others have used them up', async () => {
    const [bob, carol] = [await online('bob'), await online('carol')];
    usedUp();
    await carol.client.send('bob', 'Hi');
    await vi.waitFor(() => {
      expect(available()).toBe(50);
    });
    await received(bob, ['Hi']);
    expect(bob.errors).toEqual([]);
  });

  it('are replaced after reconnecting without a new login', async () => {
    const bob = await online('bob');
    usedUp();
    const logins = bob.requests.length;
    bob.sockets.at(-1)?.terminate();
    await vi.waitFor(() => {
      expect(available()).toBe(50);
    });
    expect(bob.requests.slice(logins)).toHaveLength(1); // Only the upload.
  });

  it('are not needed to start a conversation', async () => {
    const bob = await online('bob');
    usedUp();
    const alice = await online('alice');
    const before = await prekeyIds('bob');
    expect(before).toHaveLength(50);
    await alice.client.send('bob', 'No one-time prekey');
    await received(bob, ['No one-time prekey']);
    // None was spent on it. Bob may have added new ones by now.
    expect((await prekeyIds('bob')).slice(0, 50)).toEqual(before);
  });
});

describe('when both users start a chat at the same moment', () => {
  it('both messages arrive, and both users settle on the same session', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];

    // Hold back delivery, so that neither sees the other's message before sending.
    let release: () => void = () => undefined;
    const bothSent = new Promise<void>((resolve) => (release = resolve));
    const realFindKeys = Reflect.get(KeyStore.prototype, 'findKeys');
    vi.spyOn(KeyStore.prototype, 'findKeys').mockImplementation(async function (
      this: KeyStore,
      ...args
    ) {
      await bothSent;
      return realFindKeys.apply(this, args);
    });
    await Promise.all([
      alice.client.send('bob', 'From Alice'),
      bob.client.send('alice', 'From Bob'),
    ]);
    await messagesExist(2);
    release();

    await Promise.all([received(alice, ['From Bob']), received(bob, ['From Alice'])]);
    const ids = (await sessions('alice')).map(({ id }) => id);
    expect(ids).toHaveLength(2);
    expect((await sessions('bob')).map(({ id }) => id)).toEqual(ids);

    // A full exchange confirms the shared choice. The other session is no longer used.
    await alice.client.send('bob', 'Second from Alice');
    await received(bob, ['From Alice', 'Second from Alice']);
    await bob.client.send('alice', 'Second from Bob');
    await received(alice, ['From Bob', 'Second from Bob']);
    await Promise.all([allDelivered(alice), allDelivered(bob)]);
    const chosen = [ids[0], null];
    for (const name of ['alice', 'bob']) {
      const [lowest] = await sessions(name);
      expect([lowest?.id, lowest?.handshake]).toEqual(chosen);
    }
  });
});

itPlain(
  'content from a newer version is kept as such, and the next message still opens',
  async () => {
    const [alice, bob] = [await signUp('alice'), await online('bob')];
    await alice.client.send('bob', 'x');
    const raw = await openDB('e2ee-chat:alice');
    const [entry] = (await raw.getAll('outbox')) as object[];
    await raw.put('outbox', { ...entry, content: { type: 'hologram', shape: 'cube' } });
    raw.close();
    await connect(alice);
    await allDelivered(alice);
    await alice.client.send('bob', 'Plain');
    await received(bob, ['Plain']);
    expect(await allMessages(bob)).toMatchObject([
      { status: 'unsupported', text: '', problem: null },
      { status: 'received' },
    ]);
    expect(bob.errors).toEqual([]);
  },
);

describe('attacks by the server', () => {
  const allDeliveredExcept = (user: TestUser, text: string) =>
    vi.waitFor(async () => {
      const waiting = (await allMessages(user)).filter(({ status }) => status !== 'delivered');
      expect(waiting).toMatchObject([{ text, status: 'sent' }]);
    });
  const failed = (user: TestUser, problem: string) =>
    vi.waitFor(async () => {
      const last = (await allMessages(user)).at(-1);
      expect(last).toMatchObject({ status: 'failed', problem });
    });
  const unreadable = (user: TestUser) =>
    vi.waitFor(async () => {
      const messages = (await allMessages(user)).filter(({ status }) => status === 'unreadable');
      expect(messages).toMatchObject([{ text: '', problem: 'unreadable' }]);
    });

  it('a swapped signed prekey stops the sender', async () => {
    await signUp('bob');
    const alice = await online('alice');
    const own = await exportPublicKey((await generateEcdhKeyPair()).publicKey);
    db.prepare(
      `UPDATE devices SET signed_prekey = ? WHERE user_id = (SELECT id FROM users WHERE username = 'bob')`,
    ).run(own);
    await alice.client.send('bob', 'Secret');
    await failed(alice, 'invalid_keys');
    expect(queueLength()).toBe(0);
    expect(await sessions('alice')).toEqual([]);
  });

  it('a swapped identity is noticed once the user is known', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await signUp('mallory');
    await bob.client.send('alice', 'Hi');
    await received(alice, ['Hi']);
    await allDelivered(bob);

    // The server now answers for Bob with Mallory's keys, which are correctly signed.
    db.exec("UPDATE users SET username = 'old_bob' WHERE username = 'bob'");
    db.exec("UPDATE users SET username = 'bob' WHERE username = 'mallory'");
    const raw = await openDB('e2ee-chat:alice');
    await raw.clear('sessions');
    raw.close();
    await alice.client.send('bob', 'Secret');
    await failed(alice, 'identity_changed');
    expect(queueLength()).toBe(0);
  });

  it('a message relabelled as from someone else is dropped and reported', async () => {
    const [alice, bob] = [await online('alice'), await signUp('bob')];
    await signUp('carol');
    await alice.client.send('bob', 'I am Alice');
    await messagesExist(1);
    db.exec(`UPDATE messages SET sender_id = (SELECT id FROM users WHERE username = 'carol')`);
    await connect(bob);
    await unreadable(bob);
    await messagesExist(0);
    expect(bob.errors.map((error) => error.name)).toEqual(['DecryptionError']);
    expect(await texts(bob, 'received')).toEqual([]);
    // Nothing from the forged message is kept, and the prekey is still there.
    expect(await sessions('bob')).toEqual([]);
    expect(await prekeyIds('bob')).toHaveLength(50);
  });

  it('a changed message is dropped, and the next one still arrives', async () => {
    const [alice, bob] = [await online('alice'), await signUp('bob')];
    await alice.client.send('bob', 'Changed');
    await messagesExist(1);
    const { payload } = db.prepare('SELECT payload FROM messages').get() as { payload: Uint8Array };
    payload[payload.length - 1] = (payload[payload.length - 1] ?? 0) ^ 1;
    db.prepare('UPDATE messages SET payload = ?').run(payload);
    await alice.client.send('bob', 'Unchanged');
    await messagesExist(2);

    await connect(bob);
    await unreadable(bob);
    await messagesExist(0);
    await received(bob, ['Unchanged']);
    expect(bob.errors.map((error) => error.name)).toEqual(['DecryptionError']);
  });

  it('a message that is held back is noticed, until it arrives', async () => {
    const [alice, bob] = [await online('alice'), await signUp('bob')];
    for (const text of ['One', 'Two', 'Three']) await alice.client.send('bob', text);
    await messagesExist(3);
    const row = db.prepare('SELECT * FROM messages ORDER BY seq LIMIT 1 OFFSET 1').get();
    if (!row) throw new Error('No message');
    db.prepare('DELETE FROM messages WHERE seq = ?').run(row['seq'] ?? null);
    await connect(bob);
    await received(bob, ['One', 'Three']);
    expect(await bob.client.contact('alice')).toMatchObject({ missingMessages: 1 });
    await allDeliveredExcept(alice, 'Two');

    db.prepare(
      `INSERT INTO messages (id, sender_id, recipient_id, device_id, payload, queued_at)
       VALUES (:id, :sender_id, :recipient_id, :device_id, :payload, :queued_at)`,
    ).run({
      id: row['id'] ?? null,
      sender_id: row['sender_id'] ?? null,
      recipient_id: row['recipient_id'] ?? null,
      device_id: row['device_id'] ?? null,
      payload: row['payload'] ?? null,
      queued_at: row['queued_at'] ?? null,
    });
    const bobAgain = await reopen(bob);
    await received(bobAgain, ['One', 'Three', 'Two']);
    expect(await bobAgain.client.contact('alice')).toMatchObject({ missingMessages: 0 });
  });

  it('an invented sender name does not create a conversation', async () => {
    const [alice, bob] = [await online('alice'), await signUp('bob')];
    await alice.client.send('bob', 'x');
    await messagesExist(1);
    db.exec("UPDATE users SET username = 'Account locked. Call us' WHERE username = 'alice'");
    await connect(bob);
    await vi.waitFor(() => {
      expect(bob.errors.map((error) => error.name)).toEqual(['InvalidMessageError']);
    });
    expect(await bob.client.conversations()).toEqual([]);
    expect(bob.client.status).toBe('online');
  });

  it('a message for an unknown session is dropped and reported', async () => {
    const [alice, bob] = [await online('alice'), await signUp('bob')];
    await alice.client.send('bob', 'x');
    await messagesExist(1);
    const { publicKey, privateKey } = await generateEcdhKeyPair();
    const state = await startRatchet(
      await deriveSharedSecret(privateKey, publicKey),
      await exportPublicKey(publicKey),
    );
    const identity = { identityKey: new Uint8Array(65), signingKey: new Uint8Array(65) };
    const context = {
      senderId: 'alice',
      recipientId: 'bob',
      sender: identity,
      recipient: identity,
    };
    const reference = { type: 'session', sessionId: new Uint8Array(16) } as const;
    const { message } = await sealMessage(state, context, reference, 'x');
    db.prepare('UPDATE messages SET payload = ?').run(message);
    await connect(bob);
    await unreadable(bob);
    await messagesExist(0);
    expect(bob.errors.map((error) => error.name)).toEqual(['UnknownSessionError']);
  });
});
