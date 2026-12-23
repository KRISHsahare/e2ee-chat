/** Runs the web client against the real server, with IndexedDB and cookies provided for Node.js. */
import 'fake-indexeddb/auto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { exportPublicKey, generateEcdhKeyPair, sealMessage } from '@e2ee-chat/crypto';
import { openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket as NodeWebSocket } from 'ws';
import { openDatabase } from '../../server/src/database.ts';
import { type ChatServer, createChatServer } from '../../server/src/server.ts';
import { ChatClient, type ChatClientOptions } from '../src/client/chat-client.ts';
import type { ChatMessage, Session } from '../src/client/key-store.ts';
import { KeyStore } from '../src/client/key-store.ts';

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
  received: ChatMessage[];
  errors: Error[];
  /** Bodies of all HTTP requests. */
  requests: string[];
}

/** Opens a client, acting as the browser would: adding the origin and keeping the cookie. */
async function open(username: string, options: Partial<ChatClientOptions> = {}): Promise<TestUser> {
  let cookie = '';
  const received: ChatMessage[] = [];
  const errors: Error[] = [];
  const requests: string[] = [];
  const client = await ChatClient.open({
    username,
    serverUrl,
    onMessage: (message) => received.push(message),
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
    createSocket: (url) =>
      new NodeWebSocket(url, {
        headers: { Origin: ORIGIN, Cookie: cookie },
      }) as unknown as WebSocket,
    ...options,
  });
  const user = { client, received, errors, requests };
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
  await user.client.connect();
  return user;
}

/** Opens a user's saved data again, as after closing and reopening the page. */
async function reopen(user: TestUser): Promise<TestUser> {
  await user.client.close();
  const reopened = await open(user.client.username);
  await reopened.client.logIn();
  await reopened.client.connect();
  return reopened;
}

const texts = (messages: ChatMessage[]) => messages.map((message) => message.text);
const received = (user: TestUser, count: number) =>
  vi.waitFor(() => {
    expect(user.errors).toEqual([]);
    expect(user.received).toHaveLength(count);
    return texts(user.received);
  });
const queueLength = () =>
  (db.prepare('SELECT count(*) AS n FROM messages').get() as { n: number }).n;
const queueIsEmpty = () =>
  vi.waitFor(() => {
    expect(queueLength()).toBe(0);
  });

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
    const queued: string[] = [];
    const prepare = db.prepare.bind(db);
    vi.spyOn(db, 'prepare').mockImplementation((sql) => {
      const statement = prepare(sql);
      if (sql.includes('INSERT INTO messages')) {
        const run = statement.run.bind(statement);
        vi.spyOn(statement, 'run').mockImplementation((...values) => {
          queued.push(Buffer.from(values[3] as Uint8Array).toString('latin1'));
          return run(...values);
        });
      }
      return statement;
    });

    await alice.client.send('bob', 'Hello Bob');
    expect(await received(bob, 1)).toEqual(['Hello Bob']);
    await bob.client.send('alice', 'Hello Alice');
    expect(await received(alice, 1)).toEqual(['Hello Alice']);
    await alice.client.send('bob', 'How are you?');
    expect(await received(bob, 2)).toEqual(['Hello Bob', 'How are you?']);

    expect(queued).toHaveLength(3);
    for (const payload of queued) expect(payload).not.toMatch(/Hello|How/);
    await queueIsEmpty();

    // Both used one session, and stopped sending the handshake once it was confirmed.
    const [ofAlice, ofBob] = [await sessions('alice'), await sessions('bob')];
    expect(ofAlice).toHaveLength(1);
    expect(ofBob.map(({ id }) => id)).toEqual(ofAlice.map(({ id }) => id));
    expect(ofAlice[0]?.handshake).toBeNull();
    expect(queued[2]?.length).toBeLessThan((queued[0]?.length ?? 0) - 200);
    expect((await alice.client.messages('bob')).map((m) => [m.direction, m.text])).toEqual([
      ['sent', 'Hello Bob'],
      ['received', 'Hello Alice'],
      ['sent', 'How are you?'],
    ]);
  });

  it('decrypt when the recipient was offline, even after a restart', async () => {
    const bob = await signUp('bob');
    await bob.client.close();
    const alice = await online('alice');
    await alice.client.send('bob', 'First');
    await alice.client.send('bob', 'Second');
    expect(queueLength()).toBe(2);
    await alice.client.close(); // Alice does not need to be there either.

    const bobAgain = await reopen(bob);
    expect(await received(bobAgain, 2)).toEqual(['First', 'Second']);
    await queueIsEmpty();

    await bobAgain.client.send('alice', 'Got them');
    expect(await received(await reopen(alice), 1)).toEqual(['Got them']);
  });

  it('keep their order when sent at the same time, in one session', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    const sent = Array.from({ length: 20 }, (_, index) => `Message ${String(index)}`);
    await Promise.all(sent.map((text) => alice.client.send('bob', text)));
    expect(await received(bob, 20)).toEqual(sent);
    expect(await sessions('alice')).toHaveLength(1);
  });

  it('are saved once when the server delivers them twice', async () => {
    const [alice, bob] = [await online('alice'), await signUp('bob')];
    await alice.client.send('bob', 'Only once');
    db.exec(`INSERT INTO messages (id, sender_id, recipient_id, payload, queued_at)
      SELECT '00000000-0000-4000-8000-000000000000', sender_id, recipient_id, payload, 0
      FROM messages`);
    expect(queueLength()).toBe(2);
    await bob.client.connect();
    await queueIsEmpty();
    expect(await received(bob, 1)).toEqual(['Only once']);
    expect(await bob.client.messages('alice')).toHaveLength(1);
  });

  it('are refused before sending when too long, for oneself or unconnected', async () => {
    const alice = await online('alice');
    await signUp('bob');
    await expect(alice.client.send('bob', 'x'.repeat(33_000))).rejects.toThrow('too long');
    await expect(alice.client.send('alice', 'hi')).rejects.toThrow('yourself');
    await expect(alice.client.send('nobody', 'hi')).rejects.toMatchObject({ status: 404 });
    const carol = await signUp('carol');
    await expect(carol.client.send('bob', 'hi')).rejects.toThrow('Not connected');
    // An error does not block later messages.
    await alice.client.send('bob', 'x'.repeat(32_000));
    expect(queueLength()).toBe(1);
  });
});

describe('one-time prekeys', () => {
  it('are deleted after use, and more are uploaded when they run low', async () => {
    const bob = await online('bob', { prekeys: { full: 4, low: 3 } });
    expect(await prekeyIds('bob')).toEqual([1, 2, 3, 4]);
    const available = () =>
      (
        db
          .prepare(
            `SELECT count(*) AS n FROM one_time_prekeys JOIN users ON users.id = user_id
             WHERE username = 'bob' AND issued = 0`,
          )
          .get() as { n: number }
      ).n;

    const alice = await online('alice');
    await alice.client.send('bob', 'One');
    await alice.client.send('bob', 'Two');
    await received(bob, 2);
    expect(await prekeyIds('bob')).toEqual([2, 3, 4]);
    expect(available()).toBe(3);

    // Bob drops below 3 now, so he goes back up to 4. IDs are never used again.
    const carol = await online('carol');
    await carol.client.send('bob', 'Three');
    await received(bob, 3);
    await vi.waitFor(() => {
      expect(available()).toBe(4);
    });
    expect(await prekeyIds('bob')).toEqual([3, 4, 5, 6]);
  });

  it('are not needed to start a conversation', async () => {
    const bob = await online('bob');
    db.exec('UPDATE one_time_prekeys SET issued = 1');
    const alice = await online('alice');
    await alice.client.send('bob', 'No one-time prekey');
    expect((await sessions('alice'))[0]?.handshake?.oneTimePrekeyId).toBeNull();
    expect(await received(bob, 1)).toEqual(['No one-time prekey']);
    expect(await prekeyIds('bob')).toHaveLength(50);
  });
});

describe('when both users start a chat at the same moment', () => {
  it('both messages arrive, and both users settle on the same session', async () => {
    const [alice, bob] = [await signUp('alice'), await signUp('bob')];
    await Promise.all([alice.client.connect(), bob.client.connect()]);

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
    release();

    expect(await received(alice, 1)).toEqual(['From Bob']);
    expect(await received(bob, 1)).toEqual(['From Alice']);
    const ids = (await sessions('alice')).map(({ id }) => id);
    expect(ids).toHaveLength(2);
    expect((await sessions('bob')).map(({ id }) => id)).toEqual(ids);

    // A full exchange confirms the shared choice. The other session is no longer used.
    await alice.client.send('bob', 'Second from Alice');
    await received(bob, 2);
    await bob.client.send('alice', 'Second from Bob');
    await received(alice, 2);
    const chosen = [ids[0], null];
    for (const name of ['alice', 'bob']) {
      const [lowest] = await sessions(name);
      expect([lowest?.id, lowest?.handshake]).toEqual(chosen);
    }
  });
});

describe('attacks by the server', () => {
  it('a swapped signed prekey stops the sender', async () => {
    await signUp('bob');
    const alice = await online('alice');
    const own = await exportPublicKey((await generateEcdhKeyPair()).publicKey);
    db.prepare("UPDATE users SET signed_prekey = ? WHERE username = 'bob'").run(own);
    await expect(alice.client.send('bob', 'Secret')).rejects.toThrow('signature on the prekey');
    expect(queueLength()).toBe(0);
    expect(await sessions('alice')).toEqual([]);
  });

  it('a swapped identity is noticed once the user is known', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await signUp('mallory');
    await bob.client.send('alice', 'Hi');
    await received(alice, 1);

    // The server now answers for Bob with Mallory's keys, which are correctly signed.
    db.exec("UPDATE users SET username = 'old_bob' WHERE username = 'bob'");
    db.exec("UPDATE users SET username = 'bob' WHERE username = 'mallory'");
    const raw = await openDB('e2ee-chat:alice');
    await raw.clear('sessions');
    raw.close();
    await expect(alice.client.send('bob', 'Secret')).rejects.toThrow('have changed');
    expect(queueLength()).toBe(0);
  });

  it('a message relabelled as from someone else is dropped and reported', async () => {
    const [alice, bob] = [await online('alice'), await signUp('bob')];
    await signUp('carol');
    await alice.client.send('bob', 'I am Alice');
    db.exec(`UPDATE messages SET sender_id = (SELECT id FROM users WHERE username = 'carol')`);
    await bob.client.connect();
    await queueIsEmpty();
    expect(bob.errors.map((error) => error.name)).toEqual(['DecryptionError']);
    expect(bob.received).toEqual([]);
    // Nothing from the forged message is kept, and the prekey is still there.
    expect(await sessions('bob')).toEqual([]);
    expect(await prekeyIds('bob')).toHaveLength(50);
  });

  it('a changed message is dropped, and the next one still arrives', async () => {
    const [alice, bob] = [await online('alice'), await signUp('bob')];
    await alice.client.send('bob', 'Changed');
    const { payload } = db.prepare('SELECT payload FROM messages').get() as { payload: Uint8Array };
    payload[payload.length - 1] = (payload[payload.length - 1] ?? 0) ^ 1;
    db.prepare('UPDATE messages SET payload = ?').run(payload);
    await alice.client.send('bob', 'Unchanged');

    await bob.client.connect();
    await queueIsEmpty();
    expect(texts(bob.received)).toEqual(['Unchanged']);
    expect(bob.errors.map((error) => error.name)).toEqual(['DecryptionError']);
  });

  it('a message for an unknown session is dropped and reported', async () => {
    const [alice, bob] = [await online('alice'), await signUp('bob')];
    await alice.client.send('bob', 'x');
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
    ]);
    const identity = { identityKey: new Uint8Array(65), signingKey: new Uint8Array(65) };
    const context = {
      senderId: 'alice',
      recipientId: 'bob',
      sender: identity,
      recipient: identity,
    };
    const reference = { type: 'session', sessionId: new Uint8Array(16) } as const;
    db.prepare('UPDATE messages SET payload = ?').run(
      await sealMessage(key, context, reference, 'x'),
    );
    await bob.client.connect();
    await queueIsEmpty();
    expect(bob.errors.map((error) => error.name)).toEqual(['UnknownSessionError']);
  });
});
