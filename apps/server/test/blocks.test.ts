/** Blocking, and the typing signal, which has to respect it. */
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openDatabase } from '../src/database.ts';
import { type ChatServer, createChatServer } from '../src/server.ts';
import { Client } from './client.ts';

let db: DatabaseSync;
let server: ChatServer;
let address: string;

beforeEach(async () => {
  db = openDatabase(':memory:');
  server = createChatServer({ db, log: () => undefined });
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  address = `127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;
});
afterEach(() => {
  server.close();
  db.close();
});

const PAYLOAD = new Uint8Array([1, 2, 3]);
const waiting = () => (db.prepare('SELECT count(*) AS n FROM messages').get() as { n: number }).n;

it('refuses messages and keys in both directions, until unblocked', async () => {
  const [alice, bob, carol] = [
    await Client.start(address, 'alice', 5),
    await Client.start(address, 'bob', 5),
    await Client.start(address, 'carol', 5),
  ];
  await Promise.all([alice.connect(), bob.connect(), carol.connect()]);
  expect((await bob.request('PUT', '/api/blocks/alice')).status).toBe(204);
  expect((await bob.request('PUT', '/api/blocks/alice')).status).toBe(204); // Again is fine.

  for (const [from, to] of [
    [alice, 'bob'],
    [bob, 'alice'],
  ] as const) {
    expect(await from.send(to, PAYLOAD)).toMatchObject({ type: 'error', error: 'blocked' });
    const bundle = await from.post(`/api/users/${to}/bundle`);
    expect([bundle.status, await bundle.json()]).toEqual([403, { error: 'blocked' }]);
  }
  expect((await carol.send('bob', PAYLOAD)).type).toBe('queued');

  // Only the one who blocked can undo it.
  expect((await alice.request('DELETE', '/api/blocks/bob')).status).toBe(204);
  expect((await alice.send('bob', PAYLOAD)).error).toBe('blocked');
  expect((await bob.request('DELETE', '/api/blocks/alice')).status).toBe(204);
  expect((await alice.send('bob', PAYLOAD)).type).toBe('queued');
});

it('deletes what the blocked user had waiting, and nothing else', async () => {
  const alice = await Client.start(address, 'alice');
  const bob = await Client.start(address, 'bob');
  const carol = await Client.start(address, 'carol');
  await Promise.all([alice.connect(), carol.connect()]);
  await alice.send('bob', PAYLOAD);
  await carol.send('bob', PAYLOAD);
  await alice.send('carol', PAYLOAD);
  await bob.request('PUT', '/api/blocks/alice');
  expect(waiting()).toBe(2);
});

it('needs a login, the right origin, and another user that exists', async () => {
  const alice = await Client.start(address, 'alice');
  await Client.start(address, 'bob');
  const put = async (path: string, headers = {}) =>
    (await alice.request('PUT', path, undefined, headers)).status;
  expect(await put('/api/blocks/bob', { Cookie: '' })).toBe(401);
  expect(await put('/api/blocks/bob', { Origin: 'https://evil.example' })).toBe(403);
  expect(await put('/api/blocks/nobody')).toBe(404);
  expect(await put('/api/blocks/alice')).toBe(400);
  expect(await put('/api/blocks/Not%20a%20name')).toBe(400);
  expect((db.prepare('SELECT count(*) AS n FROM blocks').get() as { n: number }).n).toBe(0);
});

it('passes on typing with the real sender, never stores it, and respects blocks', async () => {
  const alice = await Client.start(address, 'alice');
  const bob = await Client.start(address, 'bob');
  await Promise.all([alice.connect(), bob.connect()]);
  alice.sendRaw({ type: 'typing', to: 'bob' });
  expect(await bob.next()).toEqual({ type: 'typing', from: 'alice' });
  alice.sendRaw({ type: 'typing', to: 'bob', from: 'carol' });
  expect(await alice.next()).toEqual({ type: 'error', error: 'invalid_message' });
  expect(waiting()).toBe(0);

  await bob.request('PUT', '/api/blocks/alice');
  alice.sendRaw({ type: 'typing', to: 'bob' });
  alice.sendRaw({ type: 'typing', to: 'nobody' });
  // No answer in any case, or it would tell who is online or has blocked us.
  expect(await alice.settle()).toBe(0);
  expect(await bob.settle()).toBe(0);
});
