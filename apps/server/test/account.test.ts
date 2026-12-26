/** Logins, signed prekeys and deleting an account, also against someone with a stolen cookie. */
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Config } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { type ChatServer, createChatServer } from '../src/server.ts';
import { Client } from './client.ts';

let db: DatabaseSync;
let server: ChatServer;
let address: string;

async function start(config: Partial<Config> = {}): Promise<void> {
  db = openDatabase(':memory:');
  server = createChatServer({ db, config, log: () => undefined });
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  address = `127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;
}
const stop = () => {
  server.close();
  db.close();
};
beforeEach(() => start());
afterEach(() => {
  vi.useRealTimers();
  stop();
});

interface Login {
  id: string;
  createdAt: number;
  lastUsedAt: number;
  isCurrent: boolean;
  isConnected: boolean;
}
const logins = async (client: Client) =>
  ((await (await client.request('GET', '/api/sessions')).json()) as { sessions: Login[] }).sessions;
const status = async (response: Promise<Response>) => (await response).status;
const rows = (table: string) => db.prepare(`SELECT * FROM ${table}`).all();

/** Logs in once more without the cookie, as another browser with the same keys. */
async function logInElsewhere(client: Client): Promise<string> {
  const { cookie } = client;
  client.cookie = '';
  await client.logIn();
  const other = client.cookie;
  client.cookie = cookie;
  return other;
}

describe('logins', () => {
  it('are listed without the token, an address or a browser name', async () => {
    const alice = await Client.start(address, 'alice');
    await alice.connect();
    const response = await alice.request('GET', '/api/sessions');
    const text = await response.text();
    expect(text).not.toContain(alice.cookie.split('=')[1]);
    expect(
      Object.keys((JSON.parse(text) as { sessions: Login[] }).sessions[0] ?? {}).sort(),
    ).toEqual(['createdAt', 'deviceId', 'id', 'isConnected', 'isCurrent', 'lastUsedAt']);
    expect(await logins(alice)).toMatchObject([{ isCurrent: true, isConnected: true }]);
  });

  it('from elsewhere are reported at once, and can be ended', async () => {
    const alice = await Client.start(address, 'alice');
    await alice.connect();
    const stolen = await logInElsewhere(alice);
    const notice = await alice.next();
    expect(notice.type).toBe('login');
    expect((await logins(alice)).map(({ isCurrent }) => isCurrent).sort()).toEqual([false, true]);

    const thief = await Client.create(address, 'alice');
    thief.cookie = stolen;
    await thief.connect();
    if (!thief.socket) throw new Error('Not connected');
    const closed = once(thief.socket, 'close');
    expect(await status(alice.request('DELETE', `/api/sessions/${notice.id ?? ''}`))).toBe(204);
    expect((await closed)[0]).toBe(4001);
    expect(await status(thief.request('GET', '/api/sessions'))).toBe(401);
    await expect(thief.connect()).rejects.toThrow();
    expect(await logins(alice)).toHaveLength(1);
  });

  it('can all be ended except the own one', async () => {
    const alice = await Client.start(address, 'alice');
    const others = [await logInElsewhere(alice), await logInElsewhere(alice)];
    expect(await status(alice.request('DELETE', '/api/sessions'))).toBe(204);
    expect(await logins(alice)).toMatchObject([{ isCurrent: true }]);
    for (const cookie of others) {
      expect(
        await status(alice.request('GET', '/api/sessions', undefined, { Cookie: cookie })),
      ).toBe(401);
    }
  });

  it('of another user can neither be seen nor ended', async () => {
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    const [login] = await logins(alice);
    expect(await status(bob.request('DELETE', `/api/sessions/${login?.id ?? ''}`))).toBe(404);
    expect(await status(bob.request('DELETE', '/api/sessions'))).toBe(204);
    expect(await status(bob.request('DELETE', '/api/sessions/not-an-id'))).toBe(400);
    expect(await logins(alice)).toHaveLength(1);
    const evil = { Origin: 'https://evil.example' };
    expect(await status(alice.request('DELETE', '/api/sessions', undefined, evil))).toBe(403);
    for (const method of ['GET', 'DELETE']) {
      expect(await status(alice.request(method, '/api/sessions', undefined, { Cookie: '' }))).toBe(
        401,
      );
    }
  });

  it('replace the one before in the same browser', async () => {
    const alice = await Client.start(address, 'alice');
    const { cookie } = alice;
    await alice.logIn();
    expect(alice.cookie).not.toBe(cookie);
    expect(await logins(alice)).toHaveLength(1);
    expect(await status(alice.request('GET', '/api/sessions', undefined, { Cookie: cookie }))).toBe(
      401,
    );
  });

  it('end after a time without use, but not while they are used', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const alice = await Client.start(address, 'alice');
    const unused = await logInElsewhere(alice);
    const hour = 60 * 60_000;
    for (let step = 0; step < 3; step++) {
      vi.setSystemTime(Date.now() + hour);
      expect(await logins(alice)).toHaveLength(step === 0 ? 2 : 1);
    }
    expect(await status(alice.request('GET', '/api/sessions', undefined, { Cookie: unused }))).toBe(
      401,
    );
  });
});

describe('a new signed prekey', () => {
  it('replaces the old one, and an old one never comes back', async () => {
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    expect((await bob.fetchBundle('alice')).signedPrekey).toMatchObject({
      keyId: 1,
      createdAt: null,
    });
    const [second, third] = [await alice.newPrekey(2), await alice.newPrekey(3)];
    expect(await status(alice.request('PUT', '/api/signed-prekey', third))).toBe(204);
    expect((await bob.fetchBundle('alice')).signedPrekey).toEqual(third);
    for (const old of [third, second]) {
      expect(await status(alice.request('PUT', '/api/signed-prekey', old))).toBe(409);
    }
    const login = (await (await alice.logIn()).json()) as { signedPrekeyId: number };
    expect(login.signedPrekeyId).toBe(3);
  });

  it('needs a login and a signature over all of it', async () => {
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    const prekey = await alice.newPrekey(2);
    const { createdAt: _, ...undated } = prekey;
    const invalid = [
      { ...prekey, keyId: 3 },
      { ...prekey, createdAt: prekey.createdAt + 1 },
      { ...prekey, publicKey: (await alice.newPrekey(2)).publicKey },
      { ...prekey, createdAt: -1 },
      { ...prekey, privateKey: 'AAAA' },
      undated,
      await bob.newPrekey(2),
    ];
    for (const body of invalid) {
      expect(await status(alice.request('PUT', '/api/signed-prekey', body))).toBe(400);
    }
    const noCookie = { Cookie: '' };
    expect(await status(alice.request('PUT', '/api/signed-prekey', prekey, noCookie))).toBe(401);
    expect(rows('devices')).toMatchObject([{ signed_prekey_id: 1 }, { signed_prekey_id: 1 }]);
  });
});

it('the keys that others get can be looked up without using a prekey', async () => {
  const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
  const keysOf = (name: string, client: Client) =>
    client.request('GET', `/api/users/${name}/identity`);
  const before = rows('one_time_prekeys');
  const keys = (await (await keysOf('alice', alice)).json()) as Record<string, unknown>;
  expect(rows('one_time_prekeys')).toEqual(before);
  const { oneTimePrekey, ...bundle } = await bob.fetchBundle('alice');
  expect(oneTimePrekey).not.toBeNull();
  expect(keys).toEqual(bundle);

  expect(await status(keysOf('nobody', alice))).toBe(404);
  expect(await status(alice.request('PUT', '/api/blocks/bob'))).toBe(204);
  expect(await status(keysOf('alice', bob))).toBe(403);
  bob.cookie = '';
  expect(await status(keysOf('alice', bob))).toBe(401);
});

describe('deleting an account', () => {
  const confirm = async (client: Client) => {
    const { challenge, signature } = await client.signChallenge(
      await client.requestChallenge(),
      'accountDeletion',
    );
    return { challenge, signature };
  };

  it('removes everything but the name, which nobody gets again', async () => {
    const [alice, bob] = [
      await Client.start(address, 'alice', 3),
      await Client.start(address, 'bob', 3),
    ];
    await Promise.all([alice.connect(), bob.connect()]);
    await bob.disconnect();
    await alice.send('bob', new Uint8Array([1]));
    await alice.request('PUT', '/api/blocks/bob');
    await bob.request('PUT', '/api/blocks/alice');
    if (!alice.socket) throw new Error('Not connected');
    const closed = once(alice.socket, 'close');
    expect(await status(alice.request('DELETE', '/api/account', await confirm(alice)))).toBe(204);
    expect((await closed)[0]).toBe(4001);

    expect(rows('users')).toMatchObject([{ username: 'bob' }]);
    for (const table of ['messages', 'blocks', 'login_challenges']) expect(rows(table)).toEqual([]);
    expect(rows('sessions')).toHaveLength(1);
    expect(rows('one_time_prekeys')).toHaveLength(3);
    expect(await status(alice.request('GET', '/api/sessions'))).toBe(401);
    expect(await status(bob.request('GET', '/api/users/alice'))).toBe(404);
    const again = await Client.create(address, 'alice');
    expect(await status(again.post('/api/register', await again.registration()))).toBe(409);
  });

  it('is refused with only a cookie, or with a signature for something else', async () => {
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    const attempt = (body: unknown) => status(alice.request('DELETE', '/api/account', body));
    const login = await alice.signChallenge(await alice.requestChallenge());
    expect(await attempt({ challenge: login.challenge, signature: login.signature })).toBe(403);
    expect(await attempt(await confirm(bob))).toBe(403);
    const forged = { ...(await confirm(bob)), challenge: await alice.requestChallenge() };
    expect(await attempt(forged)).toBe(403);
    expect(await attempt({})).toBe(400);
    expect(await attempt(undefined)).toBe(400);
    const good = await confirm(alice);
    expect(await status(bob.request('DELETE', '/api/account', good))).toBe(403);
    expect(rows('users')).toHaveLength(2);
    expect(await attempt(good)).toBe(204);
    expect(await attempt(good)).toBe(401);
  });
});
