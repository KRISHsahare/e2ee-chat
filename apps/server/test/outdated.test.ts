/** Pages that are too old are asked to reload, before they get or send anything. */
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { type ChatServer, createChatServer } from '../src/server.ts';
import { Client } from './client.ts';

let db: DatabaseSync;
let server: ChatServer;
let logged: string;

async function start(oldestApp?: number): Promise<{ alice: Client; bob: Client }> {
  db = openDatabase(':memory:');
  logged = '';
  server = createChatServer({
    db,
    config: oldestApp === undefined ? {} : { oldestApp },
    log: (event, fields) => (logged += JSON.stringify({ event, ...fields })),
  });
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  const address = `127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;
  const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
  return { alice, bob };
}

afterEach(() => {
  server.close();
  db.close();
});

const waiting = () => db.prepare('SELECT count(*) AS n FROM messages').get();

it.each(['', '?app=1', '?app=x', '?app=-3', '?app=', '?app=1e9', '?other=5'])(
  'a page with "%s" is closed with a reason of its own, and gets nothing',
  async (query) => {
    const { alice, bob } = await start(2);
    await bob.connect({}, '?app=2');
    await bob.send('alice', Buffer.from('waiting'));
    const heard: unknown[] = [];
    const connected = alice.connect({}, query);
    alice.socket?.on('message', (data) => heard.push(data));
    const closed = once(alice.socket as NonNullable<typeof alice.socket>, 'close');
    await connected;
    // Whatever it sends meanwhile is not taken either.
    alice.sendRaw({ type: 'send', ref: '1', to: 'bob', payload: 'AAAA' });
    expect((await closed)[0]).toBe(4002);
    expect(heard).toEqual([]);
    expect(waiting()).toEqual({ n: 1 });
    expect(logged).toContain('outdated');
  },
);

it('a page that is new enough, or newer, is served', async () => {
  const { alice, bob } = await start(2);
  await bob.connect({}, '?app=2');
  await alice.connect({}, '?app=3');
  await bob.send('alice', Buffer.from('Hello'));
  expect((await alice.next()).type).toBe('message');
});

it('without a session, nobody learns which versions are served', async () => {
  const { alice } = await start(2);
  await expect(alice.connect({ Cookie: '' }, '?app=1')).rejects.toThrow('401');
});

it('pages from before this rule are still served today', async () => {
  const { alice } = await start();
  expect(DEFAULT_CONFIG.oldestApp).toBe(0);
  await alice.connect();
  alice.sendRaw({ type: 'ping' });
  expect((await alice.next()).type).toBe('pong');
});
