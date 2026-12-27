/** Pushes: empty, signed, only for those who asked, and only to the known push services. */
import { createPublicKey, verify } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBackup } from '../src/backup.ts';
import { type Config, DEFAULT_CONFIG } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { readEnvironment } from '../src/environment.ts';
import { type ChatServer, createChatServer } from '../src/server.ts';
import { Store } from '../src/store.ts';
import { Client } from './client.ts';

const CONTACT = 'https://chat.example/contact';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/alice-phone';
const ALL = ['message', 'group', 'contact', 'call', 'security'];
const DAY = 24 * 60 * 60_000;

let folder: string;
let db: DatabaseSync;
let server: ChatServer | undefined;
let address: string;
let logs: string[];
let pushes: { url: string; init: RequestInit }[];
/** What the push service says. */
let answer: () => Promise<Response>;

async function start(config: Partial<Config> = { push: { contact: CONTACT } }): Promise<void> {
  server?.close();
  server = createChatServer({
    db,
    config,
    log: (event, fields) => logs.push(JSON.stringify({ event, ...fields })),
    sendPush: (url, init) => {
      pushes.push({ url: url as string, init: init ?? {} });
      return answer();
    },
  });
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  address = `127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'e2ee-chat-push-'));
  db = openDatabase(join(folder, 'chat.db'));
  logs = [];
  pushes = [];
  answer = () => Promise.resolve(new Response(null, { status: 201 }));
  await start();
});
afterEach(() => {
  vi.useRealTimers();
  server?.close();
  server = undefined;
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

const subscribe = async (client: Client, endpoint = ENDPOINT, kinds = ALL) =>
  (await client.request('PUT', '/api/push', { endpoint, kinds })).status;
const saved = () =>
  (db.prepare('SELECT address FROM push_subscriptions').all() as { address: string }[]).map(
    ({ address: one }) => one,
  );

let ref = 0;
/** Sends something with a label, as the app does, and waits until the server has it. */
async function tell(from: Client, to: string, about?: string) {
  ref += 1;
  const payload = Buffer.from('ciphertext').toString('base64');
  from.sendRaw({ type: 'send', ref: String(ref), to, payload, ...(about ? { about } : {}) });
  return from.next();
}

/** Alice has asked for pushes and closed the app. Bob is there. */
async function aliceIsAway(kinds = ALL): Promise<{ alice: Client; bob: Client }> {
  const alice = await Client.start(address, 'alice');
  const bob = await Client.start(address, 'bob');
  expect(await subscribe(alice, ENDPOINT, kinds)).toBe(204);
  await bob.connect();
  return { alice, bob };
}

/** Alice opens the app and closes it again. */
async function visit(alice: Client): Promise<void> {
  await alice.connect();
  await vi.waitFor(() => {
    expect(alice.prekeyNotices.length).toBeGreaterThan(0);
  });
  alice.prekeyNotices.length = 0;
  await alice.disconnect();
}

describe('a push', () => {
  it('is empty, and signed for the push service only', async () => {
    const alice = await Client.create(address, 'alice');
    await alice.post('/api/register', await alice.registration());
    const { pushKey } = (await (await alice.logIn()).json()) as { pushKey: string };
    const bob = await Client.start(address, 'bob');
    await subscribe(alice);
    await bob.connect();
    await tell(bob, 'alice', 'message');

    expect(pushes).toHaveLength(1);
    const { url, init } = pushes[0] as (typeof pushes)[0];
    expect(url).toBe(ENDPOINT);
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(init.redirect).toBe('error');
    const { Authorization, ...rest } = init.headers as Record<string, string>;
    expect(rest).toEqual({ TTL: String((28 * DAY) / 1000), Urgency: 'high' });

    const [, token = '', key = ''] = /^vapid t=(.+), k=(.+)$/.exec(Authorization ?? '') ?? [];
    expect(key).toBe(pushKey);
    const [head = '', body = '', signature = ''] = token.split('.');
    const read = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString()) as unknown;
    expect(read(head)).toEqual({ typ: 'JWT', alg: 'ES256' });
    const claims = read(body) as { exp: number };
    expect(claims).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: expect.any(Number) as number,
      sub: CONTACT,
    });
    // At most a day, says RFC 8292.
    expect(claims.exp * 1000 - Date.now()).toBeLessThanOrEqual(DAY);
    expect(claims.exp * 1000).toBeGreaterThan(Date.now());
    const point = Buffer.from(key, 'base64url');
    expect([point.length, point[0]]).toEqual([65, 4]);
    const publicKey = createPublicKey({
      format: 'jwk',
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: point.subarray(1, 33).toString('base64url'),
        y: point.subarray(33).toString('base64url'),
      },
    });
    const signed = Buffer.from(`${head}.${body}`);
    const verifier = { key: publicKey, dsaEncoding: 'ieee-p1363' } as const;
    expect(verify('sha256', signed, verifier, Buffer.from(signature, 'base64url'))).toBe(true);
  });

  it('looks the same for every kind, and says nothing about it anywhere', async () => {
    const { alice, bob } = await aliceIsAway();
    for (const about of ['message', 'group', 'contact', 'call']) {
      await tell(bob, 'alice', about);
      await visit(alice);
    }
    expect(pushes).toHaveLength(4);
    const shapes = pushes.map(({ url, init }) => {
      const { Authorization, ...rest } = init.headers as Record<string, string>;
      return JSON.stringify([url, init.body, rest, typeof Authorization]);
    });
    expect(new Set(shapes).size).toBe(1);
    // The label is not kept, and neither who it was for nor where it went is logged.
    const columns = db.prepare("SELECT name FROM pragma_table_info('messages')").all();
    expect(JSON.stringify(columns)).not.toContain('about');
    expect(logs.filter((line) => /fcm|alice|bob|"about"/.test(line))).toEqual([]);
    expect(logs).toContain('{"event":"push_sent"}');
  });

  it('is not sent while the device is connected, or without a label', async () => {
    const { alice, bob } = await aliceIsAway();
    await tell(bob, 'alice');
    expect(pushes).toEqual([]);
    await alice.connect();
    await tell(bob, 'alice', 'message');
    expect(pushes).toEqual([]);
  });

  it('does not count as delivered: the message stays until the app confirms it', async () => {
    const { bob } = await aliceIsAway();
    await tell(bob, 'alice', 'message');
    expect(pushes).toHaveLength(1);
    expect(db.prepare('SELECT count(*) AS n FROM messages').get()).toEqual({ n: 1 });
  });

  it('comes only for the kinds that the user wants', async () => {
    const { bob } = await aliceIsAway(['group', 'call']);
    await tell(bob, 'alice', 'message');
    await tell(bob, 'alice', 'contact');
    expect(pushes).toEqual([]);
    await tell(bob, 'alice', 'group');
    expect(pushes).toHaveLength(1);
  });

  it('comes once until the user was here again', async () => {
    const { alice, bob } = await aliceIsAway();
    await tell(bob, 'alice', 'message');
    await tell(bob, 'alice', 'message');
    await tell(bob, 'alice', 'group');
    expect(pushes).toHaveLength(1);
    await visit(alice);
    await tell(bob, 'alice', 'message');
    expect(pushes).toHaveLength(2);
  });

  it('for a call may come again, but not without end', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { bob } = await aliceIsAway();
    await tell(bob, 'alice', 'message');
    await tell(bob, 'alice', 'call');
    expect(pushes).toHaveLength(1);
    for (let minute = 0; minute < 10; minute++) {
      vi.setSystemTime(Date.now() + 61_000);
      await tell(bob, 'alice', 'message');
      await tell(bob, 'alice', 'call');
      await tell(bob, 'alice', 'call');
    }
    expect(pushes).toHaveLength(5);
  });

  it('never comes from somebody who is blocked', async () => {
    const { alice, bob } = await aliceIsAway();
    await alice.request('PUT', '/api/blocks/bob');
    expect(await tell(bob, 'alice', 'call')).toMatchObject({ error: 'blocked' });
    expect(pushes).toEqual([]);
  });

  it('cannot be labelled as a security alert by a user', async () => {
    const { bob } = await aliceIsAway();
    bob.sendRaw({ type: 'send', ref: 'x', to: 'alice', payload: 'AAAA', about: 'security' });
    expect(await bob.next()).toMatchObject({ error: 'invalid_message' });
    expect(pushes).toEqual([]);
  });
});

describe('the push service', () => {
  it.each([404, 410])('answers %i: the address is deleted', async (status) => {
    answer = () => Promise.resolve(new Response(null, { status }));
    const { bob } = await aliceIsAway();
    await tell(bob, 'alice', 'message');
    await vi.waitFor(() => {
      expect(saved()).toEqual([]);
    });
    expect(logs).toContain('{"event":"push_expired"}');
  });

  it.each([
    ['has a problem', () => Promise.resolve(new Response('no', { status: 503 }))],
    ['cannot be reached', () => Promise.reject(new TypeError(`fetch failed ${ENDPOINT}`))],
  ])('%s: the message is safe, and the next one tries again', async (_name, fail) => {
    answer = fail;
    const { bob } = await aliceIsAway();
    expect(await tell(bob, 'alice', 'message')).toMatchObject({ type: 'queued' });
    await vi.waitFor(() => {
      expect(logs.filter((line) => line.includes('push_failed'))).toHaveLength(1);
    });
    expect(logs.filter((line) => line.includes('fcm'))).toEqual([]);
    expect(saved()).toEqual([ENDPOINT]);
    answer = () => Promise.resolve(new Response(null, { status: 201 }));
    await tell(bob, 'alice', 'message');
    expect(pushes).toHaveLength(2);
  });

  it('is the only thing that this server can be made to contact', async () => {
    const alice = await Client.start(address, 'alice');
    for (const endpoint of [
      'http://fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
      'https://user:secret@fcm.googleapis.com/x',
      'https://fcm.googleapis.com.evil.example/x',
      'https://evil.example/fcm.googleapis.com',
      'https://evilnotify.windows.com/x',
      'https://localhost/x',
      'https://127.0.0.1/x',
      'https://[::1]/x',
      'https://169.254.169.254/latest/meta-data',
      'file:///etc/passwd',
      'fcm.googleapis.com',
      '',
      `https://fcm.googleapis.com/${'x'.repeat(3000)}`,
    ]) {
      expect(await subscribe(alice, endpoint), endpoint).toBe(400);
    }
    expect(saved()).toEqual([]);
    for (const endpoint of [
      ENDPOINT,
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
    ]) {
      expect(await subscribe(alice, endpoint), endpoint).toBe(204);
      // One for each device.
      expect(saved()).toEqual([endpoint]);
    }
  });
});

describe('an address', () => {
  it('needs a login, and kinds that exist', async () => {
    const stranger = await Client.create(address, 'eve');
    expect(await subscribe(stranger)).toBe(401);
    expect((await stranger.request('DELETE', '/api/push')).status).toBe(401);
    const alice = await Client.start(address, 'alice');
    expect(await subscribe(alice, ENDPOINT, ['message', 'everything'])).toBe(400);
  });

  it('is gone after turning pushes off', async () => {
    const { alice, bob } = await aliceIsAway();
    expect((await alice.request('DELETE', '/api/push')).status).toBe(204);
    await tell(bob, 'alice', 'message');
    expect([saved(), pushes]).toEqual([[], []]);
  });

  it('is gone after logging out', async () => {
    const { alice, bob } = await aliceIsAway();
    expect((await alice.post('/api/logout')).status).toBe(204);
    await tell(bob, 'alice', 'message');
    expect([saved(), pushes]).toEqual([[], []]);
  });

  it('is gone after the login was ended from elsewhere', async () => {
    const { alice, bob } = await aliceIsAway();
    const again = await Client.start(address, 'carol');
    expect(again.username).toBe('carol'); // Somebody else, who must not be affected.
    await subscribe(again, `${ENDPOINT}-carol`);
    const { cookie } = alice;
    alice.cookie = '';
    await alice.logIn();
    const { sessions } = (await (await alice.request('GET', '/api/sessions')).json()) as {
      sessions: { id: string; isCurrent: boolean }[];
    };
    const other = sessions.find(({ isCurrent }) => !isCurrent);
    expect(cookie).not.toBe(alice.cookie);
    expect((await alice.request('DELETE', `/api/sessions/${other?.id ?? ''}`)).status).toBe(204);
    await tell(bob, 'alice', 'message');
    expect([saved(), pushes]).toEqual([[`${ENDPOINT}-carol`], []]);
  });

  it('stays when the login only gets too old, because the app is closed most of the time', async () => {
    const { bob } = await aliceIsAway();
    new Store(db, DEFAULT_CONFIG).deleteExpired(0);
    expect(db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
    await tell(bob, 'alice', 'message');
    expect(pushes).toHaveLength(1);
  });

  it('is deleted if no app has confirmed it for as long as messages are kept', async () => {
    const { alice } = await aliceIsAway();
    const store = new Store(db, DEFAULT_CONFIG);
    db.prepare('UPDATE push_subscriptions SET saved_at = ?').run(Date.now() - 29 * DAY);
    store.deleteExpired(0);
    expect(saved()).toEqual([ENDPOINT]);
    await alice.logIn();
    await subscribe(alice); // Starts the time again.
    db.prepare('UPDATE push_subscriptions SET saved_at = saved_at - ?').run(29 * DAY);
    store.deleteExpired(0);
    expect(saved()).toEqual([ENDPOINT]);
    db.prepare('UPDATE push_subscriptions SET saved_at = saved_at - ?').run(2 * DAY);
    store.deleteExpired(0);
    expect(saved()).toEqual([]);
  });

  it('belongs to one device only', async () => {
    const { bob } = await aliceIsAway();
    // The same browser with another account.
    const carol = await Client.start(address, 'carol');
    await subscribe(carol);
    await tell(bob, 'alice', 'message');
    expect([saved(), pushes]).toEqual([[ENDPOINT], []]);
  });

  it('is gone with the account', async () => {
    const { alice } = await aliceIsAway();
    const proof = await alice.signChallenge(await alice.requestChallenge(), 'accountDeletion');
    const { challenge, signature } = proof;
    expect((await alice.request('DELETE', '/api/account', { challenge, signature })).status).toBe(
      204,
    );
    expect(saved()).toEqual([]);
  });

  it('is not in a backup, and neither is the key', async () => {
    await aliceIsAway();
    const copy = join(folder, 'backup');
    createBackup({ databasePath: join(folder, 'chat.db'), filesPath: folder }, copy);
    const other = openDatabase(join(copy, 'chat.db'));
    for (const table of ['push_subscriptions', 'push_key']) {
      expect(other.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
    other.close();
    expect(saved()).toEqual([ENDPOINT]);
  });
});

describe('the switch of the operator', () => {
  const keyOf = async (name: string) => {
    const client = await Client.create(address, name);
    await client.post('/api/register', await client.registration());
    const answered = (await (await client.logIn()).json()) as { pushKey: string | null };
    return { client, key: answered.pushKey };
  };

  it('is off by default. Then no address is taken, and those from before are deleted', async () => {
    await aliceIsAway();
    await start({});
    expect(saved()).toEqual([]);
    const { client, key } = await keyOf('carol');
    expect(key).toBeNull();
    expect(await subscribe(client)).toBe(403);
    // A page from before the change may still send labels.
    await client.connect();
    expect(await tell(client, 'alice', 'message')).toMatchObject({ type: 'queued' });
    expect(pushes).toEqual([]);
  });

  it('keeps its key over a restart', async () => {
    const { key } = await keyOf('carol');
    expect(key).toMatch(/^[\w-]{87}$/);
    await start();
    expect((await keyOf('dave')).key).toBe(key);
  });

  it('is read from the environment, and needs a contact', () => {
    const read = (env: Record<string, string>) => readEnvironment(env).config.push;
    expect(read({})).toBeNull();
    expect(read({ PUSH: 'off', PUSH_CONTACT: CONTACT })).toBeNull();
    expect(read({ PUSH: 'on', PUSH_CONTACT: CONTACT })).toEqual({ contact: CONTACT });
    expect(read({ PUSH: 'on', PUSH_CONTACT: 'mailto:admin@chat.example' })).toEqual({
      contact: 'mailto:admin@chat.example',
    });
    for (const contact of ['', 'admin@chat.example', 'http://chat.example', 'mailto:']) {
      expect(() => read({ PUSH: 'on', PUSH_CONTACT: contact }), contact).toThrow('PUSH_CONTACT');
    }
    // Without the kept page there is no program that could show a push.
    expect(read({ PUSH: 'on', PUSH_CONTACT: CONTACT, OFFLINE_PAGES: 'off' })).toBeNull();
  });
});
