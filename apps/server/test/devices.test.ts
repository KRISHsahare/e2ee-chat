/** The registry of devices: signed lists, logins, prekeys and delivery for each device. */
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBackup, restoreBackup } from '../src/backup.ts';
import { type Config, DEFAULT_CONFIG } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { readDeviceList } from '../src/device-list.ts';
import { type ChatServer, createChatServer } from '../src/server.ts';
import { Store } from '../src/store.ts';
import { Client, createPrekeys, fromBase64, toBase64 } from './client.ts';

const LIST_LABEL = 'e2ee-chat/v1/signature/device-list';
const PROOF_LABEL = 'e2ee-chat/v1/signature/device-proof';

let folder: string;
let server: ChatServer;
let db: DatabaseSync;
let address: string;
let logs: string[];
/** Where a push went. */
let pushes: string[];

const databasePath = () => join(folder, 'chat.db');

async function start(config: Partial<Config> = { devicesPerUser: 3 }): Promise<void> {
  db = openDatabase(databasePath());
  logs = [];
  pushes = [];
  server = createChatServer({
    db,
    config,
    log: (event, fields) => logs.push(JSON.stringify({ event, ...fields })),
    sendPush: (url) => {
      pushes.push(url as string);
      return Promise.resolve(new Response(null, { status: 201 }));
    },
  });
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  address = `127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;
}

function stop(): void {
  server.close();
  if (db.isOpen) db.close();
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'e2ee-chat-'));
  await start();
});
afterEach(() => {
  stop();
  rmSync(folder, { recursive: true });
});

const payload = (value = 1) => new Uint8Array(100).fill(value);
const count = (sql: string) =>
  (db.prepare(`SELECT count(*) AS n FROM ${sql}`).get() as { n: number }).n;
const hashOf = (body: string) =>
  createHash('sha256').update(`e2ee-chat/v1/hash/device-list\0${body}`).digest('base64');

async function idOf(client: Client): Promise<string> {
  const { identityKey, signingKey } = await client.identity();
  return createHash('sha256')
    .update('e2ee-chat/v1/hash/device-id\0')
    .update(fromBase64(identityKey))
    .update(fromBase64(signingKey))
    .digest('hex')
    .slice(0, 32);
}

/** Without the signature, which is different each time it is made. */
async function publicKeys(client: Client) {
  const { identityKey, signingKey } = await client.identity();
  return { identityKey, signingKey };
}

/** What a device's entry looks like, with its own signature that it belongs to the account. */
async function entry(device: Client, account: Client, username = account.username) {
  const { signingKey } = await account.identity();
  return {
    id: await idOf(device),
    ...(await device.identity()),
    proof: await device.signAs(
      PROOF_LABEL,
      Buffer.concat([fromBase64(signingKey), Buffer.from(username)]),
    ),
    addedAt: 1798000000000,
  };
}

type Changes = Record<string, unknown>;

/** The text of a list, as an app would write it. */
async function write(
  account: Client,
  linked: Client[],
  before: { number: number; body: string } | null = null,
  changes: Changes = {},
): Promise<string> {
  const { identityKey, signingKey } = await account.identity();
  return JSON.stringify({
    v: 1,
    user: account.username,
    number: (before?.number ?? 0) + 1,
    prev: before && hashOf(before.body),
    at: Date.now(),
    account: { identityKey, signingKey },
    recovery: null,
    devices: await Promise.all([account, ...linked].map((device) => entry(device, account))),
    ...changes,
  });
}

async function put(sender: Client, body: string, signer = sender) {
  const signature = await signer.signAs(LIST_LABEL, Buffer.from(body));
  const response = await sender.request('PUT', '/api/devices', { list: body, signature });
  const text = await response.text();
  return [response.status, (text ? JSON.parse(text) : {}) as Changes] as const;
}

/** A new device of an account, with its keys only. */
async function newDevice(username: string): Promise<Client> {
  const device = await Client.create(address, username);
  device.deviceId = await idOf(device);
  return device;
}

/** Logs a linked device in, and gives the server its prekeys. */
async function bringOnline(device: Client): Promise<void> {
  expect((await device.logIn()).status).toBe(200);
  expect(
    (await device.request('PUT', '/api/signed-prekey', await device.newPrekey(1))).status,
  ).toBe(204);
  const oneTimePrekeys = await createPrekeys(1, 2);
  expect((await device.post('/api/prekeys', { oneTimePrekeys })).status).toBe(201);
}

/** An account with a first and a linked device, both logged in. */
async function startTwo(username: string) {
  const first = await Client.start(address, username, 2);
  const second = await newDevice(username);
  const body = await write(first, [second]);
  expect(await put(first, body)).toEqual([200, { number: 1 }]);
  await bringOnline(second);
  return { first, second, list: { number: 1, body } };
}

const WITH_PUSH = { devicesPerUser: 3, push: { contact: 'https://chat.example' } };
const pushAddress = (name: string) => `https://updates.push.services.mozilla.com/${name}`;

async function subscribe(device: Client, name: string, kinds = ['message', 'security']) {
  const body = { endpoint: pushAddress(name), kinds };
  expect((await device.request('PUT', '/api/push', body)).status).toBe(204);
}

const errorOf = async (response: Promise<Response>) => {
  const { status, body } = await response.then(async (one) => ({
    status: one.status,
    body: (await one.json()) as { error?: string },
  }));
  return [status, body.error];
};

describe('the switch', () => {
  it('refuses a second device by default, but takes a list with only the first', async () => {
    expect(DEFAULT_CONFIG.devicesPerUser).toBe(1);
    stop();
    await start({});
    const alice = await Client.start(address, 'alice');
    const phone = await newDevice('alice');
    expect(await put(alice, await write(alice, [phone]))).toEqual([
      409,
      { error: 'too_many_devices' },
    ]);
    expect(count('devices')).toBe(1);
    expect(await put(alice, await write(alice, []))).toEqual([200, { number: 1 }]);
  });

  it('still lets devices be removed after the limit was lowered', async () => {
    const { first, list } = await startTwo('alice');
    stop();
    await start({ devicesPerUser: 1 });
    first.address = address;
    await first.logIn();
    expect((await put(first, await write(first, [], list)))[0]).toBe(200);
  });
});

describe('a signed list', () => {
  it('adds a device that is offline, which logs in later with its own key', async () => {
    const alice = await Client.start(address, 'alice', 2);
    const phone = await newDevice('alice');
    expect(
      await errorOf(
        phone.post('/api/login/challenge', { username: 'alice', deviceId: phone.deviceId }),
      ),
    ).toEqual([404, 'unknown_device']);
    const body = await write(alice, [phone]);
    expect(await put(alice, body)).toEqual([200, { number: 1 }]);

    const own = async (client: Client) =>
      (await client.request('GET', '/api/devices')).json() as Promise<unknown>;
    const [firstId, phoneId] = [await idOf(alice), await idOf(phone)];
    const firstEntry = {
      id: firstId,
      isFirst: true,
      isReady: true,
      isConnected: false,
      oneTimePrekeysRemaining: 2,
    };
    expect(await own(alice)).toEqual({
      number: 1,
      limit: 3,
      devices: [
        { ...firstEntry, isCurrent: true },
        {
          id: phoneId,
          isFirst: false,
          isCurrent: false,
          isReady: false,
          isConnected: false,
          oneTimePrekeysRemaining: 0,
        },
      ],
    });
    await bringOnline(phone);
    await phone.connect();
    expect(await own(phone)).toEqual({
      number: 1,
      limit: 3,
      devices: [
        { ...firstEntry, isCurrent: false },
        {
          id: phoneId,
          isFirst: false,
          isCurrent: true,
          isReady: true,
          isConnected: true,
          oneTimePrekeysRemaining: 2,
        },
      ],
    });
  });

  it('is given to others exactly as it was signed, also the ones before', async () => {
    const { first, list } = await startTwo('alice');
    const bob = await Client.start(address, 'bob');
    const next = await write(first, [], list);
    await put(first, next);
    const get = async (path: string) => {
      const answer = (await (await bob.request('GET', path)).json()) as { list: string };
      return answer.list;
    };
    expect(await get('/api/users/alice/devices')).toBe(next);
    expect(await get('/api/users/alice/devices/1')).toBe(list.body);
    expect(await errorOf(bob.request('GET', '/api/users/alice/devices/3'))).toEqual([
      404,
      'unknown_list',
    ]);
    expect(await errorOf(bob.request('GET', '/api/users/alice/devices/x'))).toEqual([
      400,
      'invalid_request',
    ]);
    expect(await errorOf(bob.request('GET', '/api/users/bob/devices'))).toEqual([
      404,
      'unknown_list',
    ]);
    expect(await errorOf(bob.request('GET', '/api/users/ghost/devices'))).toEqual([
      404,
      'unknown_user',
    ]);
    await first.request('PUT', '/api/blocks/bob');
    expect(await errorOf(bob.request('GET', '/api/users/alice/devices'))).toEqual([403, 'blocked']);
    expect(await errorOf(bob.post('/api/users/alice/bundles'))).toEqual([403, 'blocked']);
  });

  it('can be sent again without changing anything', async () => {
    const { first, second, list } = await startTwo('alice');
    await second.connect();
    expect(await put(first, list.body)).toEqual([200, { number: 1 }]);
    expect(count('device_lists')).toBe(1);
    expect(count('devices')).toBe(2);
    expect(await second.settle()).toBe(0);
  });

  it('is refused when it is old, repeated with other content, or does not follow the last', async () => {
    const { first, second, list } = await startTwo('alice');
    const removed = await write(first, [], list);
    expect((await put(first, removed))[0]).toBe(200);
    const outdated = [409, { error: 'outdated_list', number: 2 }];
    // The way back to a list that still had the device.
    expect(await put(first, list.body)).toEqual(outdated);
    expect(await put(first, await write(first, [second], list))).toEqual(outdated);
    const third = { number: 2, body: 'another list' };
    expect(await put(first, await write(first, [], third))).toEqual(outdated);
    expect(count('device_lists')).toBe(2);
    expect(count('devices WHERE removed_at IS NULL')).toBe(1);
  });

  it('may skip numbers, which happens after the server went back to a backup', async () => {
    const { first, second, list } = await startTwo('alice');
    const storage = { databasePath: databasePath(), filesPath: join(folder, 'files') };
    createBackup(storage, join(folder, 'backup'));
    const two = { number: 2, body: await write(first, [], list) };
    const three = await write(first, [], two);
    await put(first, two.body);
    await put(first, three);
    stop();
    rmSync(databasePath());
    restoreBackup(join(folder, 'backup'), storage);
    await start();
    for (const client of [first, second]) client.address = address;

    // The removed device is back, until the first one shows the newer list.
    expect((await second.logIn()).status).toBe(200);
    await first.logIn();
    expect(await put(first, three)).toEqual([200, { number: 3 }]);
    expect((await second.request('GET', '/api/devices')).status).toBe(401);
    expect(
      (await second.post('/api/login/challenge', { username: 'alice', deviceId: second.deviceId }))
        .status,
    ).toBe(404);
  });

  it('is refused if anything in it is wrong', async () => {
    stop();
    const rateLimits = { ...DEFAULT_CONFIG.rateLimits, deviceList: { max: 100, windowMs: 60_000 } };
    await start({ devicesPerUser: 3, rateLimits });
    const alice = await Client.start(address, 'alice');
    const bob = await Client.start(address, 'bob');
    const phone = await newDevice('alice');
    const [own, other] = [await entry(alice, alice), await entry(phone, alice)];
    const bobKeys = await bob.identity();
    const { identityKey, signingKey } = await alice.identity();
    const forBob = await entry(phone, bob);
    const notAKey = toBase64(new Uint8Array(65).fill(4));
    const wrong: Record<string, Changes> = {
      'another user': { user: 'bob' },
      'another version': { v: 2 },
      'a number of zero': { number: 0 },
      'a first list that follows another': { prev: hashOf('x') },
      'a later list that follows none': { number: 2 },
      'another account key': { account: { identityKey, signingKey: bobKeys.signingKey } },
      'another identity key': { account: { identityKey: bobKeys.identityKey, signingKey } },
      'two account keys': { account2: { identityKey, signingKey } },
      'a private key': { privateKey: 'x' },
      'a date in the future': { at: Date.now() + 3 * 24 * 60 * 60_000 },
      'a recovery key that is none': { recovery: notAKey },
      'no devices': { devices: [] },
      'no first device': { devices: [other] },
      'a device twice': { devices: [own, other, other] },
      'an ID that does not fit the keys': { devices: [own, { ...other, id: '0'.repeat(32) }] },
      'the ID of another device': { devices: [own, { ...other, id: own.id }] },
      'a proof for another account': { devices: [own, { ...other, proof: forBob.proof }] },
      'a device of someone else': { devices: [own, { ...other, ...bobKeys, id: await idOf(bob) }] },
      'a key that is none': { devices: [own, { ...other, identityKey: notAKey }] },
      'an unsigned device key': {
        devices: [own, { ...other, identityKeySignature: own.identityKeySignature }],
      },
      'too many devices': { devices: Array.from({ length: 11 }, () => other) },
    };
    for (const [what, changes] of Object.entries(wrong)) {
      const body = await write(alice, [phone], null, changes);
      expect(await put(alice, body), what).toEqual([400, { error: 'invalid_list' }]);
    }
    const good = await write(alice, [phone]);
    // Two answers to one question. Different programs could read different ones.
    const twice = good.replace('"v":1,', '"v":1,"user":"bob",');
    for (const body of [twice, ` ${good}`, 'null', 'not json']) {
      expect(await put(alice, body), body.slice(0, 20)).toEqual([400, { error: 'invalid_list' }]);
    }
    expect(count('devices')).toBe(2);
    expect(count('device_lists')).toBe(0);
    expect(logs.filter((line) => line.includes('device_list_refused')).length).toBeGreaterThan(20);
  });

  it('is refused with the signature of anyone but the account, or for something else', async () => {
    const alice = await Client.start(address, 'alice');
    const phone = await newDevice('alice');
    const body = await write(alice, [phone]);
    const invalid = [400, { error: 'invalid_list' }];
    expect(await put(alice, body, phone)).toEqual(invalid);
    const send = async (list: string, signature: string) =>
      (await alice.request('PUT', '/api/devices', { list, signature })).status;
    const signature = await alice.signAs(LIST_LABEL, Buffer.from(body));
    expect(await send(body.replace('1798000000000', '1798000000001'), signature)).toBe(400);
    expect(await send(body, await alice.signAs(PROOF_LABEL, Buffer.from(body)))).toBe(400);
    expect(await send(body, signature)).toBe(200);
  });

  it('never takes a removed device back', async () => {
    const { first, second, list } = await startTwo('alice');
    const two = { number: 2, body: await write(first, [], list) };
    await put(first, two.body);
    expect(await put(first, await write(first, [second], two))).toEqual([
      409,
      { error: 'device_removed' },
    ]);
  });

  it('is only taken from the first device, and not without a login', async () => {
    const { first, second, list } = await startTwo('alice');
    const bob = await Client.start(address, 'bob');
    const next = await write(first, [], list);
    // The signature is right each time. A linked device or another user could have copied it.
    expect(await put(second, next, first)).toEqual([403, { error: 'not_first_device' }]);
    expect(await put(bob, next, first)).toEqual([400, { error: 'invalid_list' }]);
    const stranger = await Client.create(address, 'alice');
    expect((await put(stranger, next, first))[0]).toBe(401);
    expect(count('device_lists')).toBe(1);
  });

  it('is limited', async () => {
    stop();
    const rateLimits = { ...DEFAULT_CONFIG.rateLimits, deviceList: { max: 2, windowMs: 60_000 } };
    await start({ rateLimits });
    const alice = await Client.start(address, 'alice');
    const body = await write(alice, []);
    const statuses = [await put(alice, body), await put(alice, body), await put(alice, body)];
    expect(statuses.map(([status]) => status)).toEqual([200, 200, 429]);
  });

  it('does not add devices when the server is full, but removes them', async () => {
    const { first, second, list } = await startTwo('alice');
    stop();
    await start({ devicesPerUser: 3, maxDatabaseBytes: 1 });
    first.address = address;
    await first.logIn();
    const third = await newDevice('alice');
    expect(await put(first, await write(first, [second, third], list))).toEqual([
      503,
      { error: 'server_full' },
    ]);
    expect((await put(first, await write(first, [], list)))[0]).toBe(200);
  });
});

describe('a device', () => {
  it('can only log in with its own key, and its challenge is for nobody else', async () => {
    const { first, second } = await startTwo('alice');
    const signed = async (signer: Client, challenger: Client, deviceId?: string) =>
      (
        await signer.post('/api/login', {
          ...(await signer.signChallenge(await challenger.requestChallenge())),
          ...(deviceId === undefined ? {} : { deviceId }),
        })
      ).status;
    expect(await signed(second, second, second.deviceId)).toBe(200);
    expect(await signed(first, second, second.deviceId)).toBe(401);
    expect(await signed(second, first)).toBe(401);
    expect(await signed(second, first, second.deviceId)).toBe(401);
    expect(await signed(first, second)).toBe(401);
    expect(await signed(first, first)).toBe(200);
  });

  it('is named in the answer to a login and in the list of logins', async () => {
    const { first, second } = await startTwo('alice');
    const login = (await (await second.logIn()).json()) as Changes;
    expect(login).toMatchObject({
      deviceId: second.deviceId,
      signedPrekeyId: 1,
      oneTimePrekeysRemaining: 2,
    });
    const { sessions } = (await (await first.request('GET', '/api/sessions')).json()) as {
      sessions: { deviceId: string }[];
    };
    expect(new Set(sessions.map(({ deviceId }) => deviceId))).toEqual(
      new Set([await idOf(first), second.deviceId]),
    );
  });

  it('has prekeys of its own, which its own key has to sign', async () => {
    const { first, second } = await startTwo('alice');
    const upload = async (client: Client, prekey: unknown) =>
      (await client.request('PUT', '/api/signed-prekey', prekey)).status;
    expect(await upload(second, await first.newPrekey(2))).toBe(400);
    expect(await upload(first, await second.newPrekey(2))).toBe(400);
    expect(await upload(second, await second.newPrekey(2))).toBe(204);

    const bob = await Client.start(address, 'bob');
    // What apps of today ask for is still the first device, and costs the others nothing.
    const old = await bob.fetchBundle('alice');
    expect(old).toMatchObject({
      ...(await publicKeys(first)),
      signedPrekey: { keyId: 1 },
      oneTimePrekey: { keyId: 1 },
    });
    const response = await bob.post('/api/users/alice/bundles');
    expect(await response.json()).toMatchObject({
      username: 'alice',
      number: 1,
      devices: [
        {
          id: await idOf(first),
          ...(await publicKeys(first)),
          signedPrekey: { keyId: 1 },
          oneTimePrekey: { keyId: 2 },
        },
        {
          id: second.deviceId,
          ...(await publicKeys(second)),
          signedPrekey: { keyId: 2 },
          oneTimePrekey: { keyId: 1 },
        },
      ],
    });
    const { devices } = (await (await second.post('/api/users/alice/bundles')).json()) as {
      devices: Changes[];
    };
    expect(devices.map(({ id }) => id)).toEqual([await idOf(first)]);
  });

  it('that has no prekeys yet is shown as such, and gives none away', async () => {
    const alice = await Client.start(address, 'alice');
    const phone = await newDevice('alice');
    await put(alice, await write(alice, [phone]));
    await phone.logIn();
    await phone.post('/api/prekeys', { oneTimePrekeys: await createPrekeys(1, 1) });
    const bob = await Client.start(address, 'bob');
    const { devices } = (await (await bob.post('/api/users/alice/bundles')).json()) as {
      devices: Changes[];
    };
    expect(devices[1]).toMatchObject({
      id: phone.deviceId,
      signedPrekey: null,
      oneTimePrekey: null,
    });
    expect(count('one_time_prekeys WHERE issued = 1')).toBe(1);
  });

  it('hears about new lists, and about prekeys only its own', async () => {
    const { first, second, list } = await startTwo('alice');
    const [bob] = [await Client.start(address, 'bob')];
    for (const client of [first, second, bob]) await client.connect();
    const third = await newDevice('alice');
    await put(first, await write(first, [second, third], list));
    for (const client of [first, second])
      expect(await client.next()).toEqual({ type: 'devices', number: 2 });
    expect(await bob.settle()).toBe(0);
    await bob.fetchBundle('alice');
    await Promise.all([first.settle(), second.settle()]);
    expect(first.prekeyNotices).toEqual([2, 1]);
    expect(second.prekeyNotices).toEqual([2]);
  });

  it('cannot delete the account unless it is the first', async () => {
    const { first, second } = await startTwo('alice');
    const remove = async (asker: Client, signer: Client) => {
      const { challenge, signature } = await signer.signChallenge(
        await asker.requestChallenge(),
        'accountDeletion',
      );
      return (await asker.request('DELETE', '/api/account', { challenge, signature })).status;
    };
    expect(await remove(second, second)).toBe(403);
    expect(await remove(first, second)).toBe(403);
    expect(await remove(first, first)).toBe(204);
    for (const table of ['users', 'devices', 'device_lists', 'one_time_prekeys', 'sessions']) {
      expect(count(table), table).toBe(0);
    }
  });
});

describe('a message', () => {
  it('goes to one device, and only that one can confirm it', async () => {
    const { first, second } = await startTwo('alice');
    const bob = await Client.start(address, 'bob');
    for (const client of [first, second, bob]) await client.connect();
    const to = async (device: Client, value: number) =>
      bob.send('alice', payload(value), { id: await idOf(device), list: 1 });
    expect((await to(second, 2)).type).toBe('queued');
    const received = await second.next();
    expect(fromBase64(received.payload ?? '')).toEqual(payload(2));
    expect(await first.settle()).toBe(0);
    first.ack(received);
    await first.settle();
    expect(count('messages')).toBe(1);
    second.ack(received);
    await second.settle();
    expect(count('messages')).toBe(0);
    // Apps of today name no device. Theirs go to the first.
    await bob.send('alice', payload(3));
    expect(fromBase64((await first.next()).payload ?? '')).toEqual(payload(3));
    expect(await second.settle()).toBe(0);
  });

  it('waits for a device that is offline, also when the server starts again', async () => {
    const { first, second } = await startTwo('alice');
    await first.connect();
    // Also how a user's own devices hear what the others wrote.
    expect(
      (await first.send('alice', payload(7), { id: second.deviceId ?? '', list: 1 })).type,
    ).toBe('queued');
    stop();
    await start();
    second.address = address;
    expect((await second.request('GET', '/api/devices')).status).toBe(200);
    await second.connect();
    expect(await second.next()).toMatchObject({ from: 'alice', payload: toBase64(payload(7)) });
  });

  it('is refused for an old list and for a device that is not in it', async () => {
    const { first, second, list } = await startTwo('alice');
    const bob = await Client.start(address, 'bob');
    await bob.connect();
    const id = second.deviceId ?? '';
    expect(await bob.send('alice', payload(), { id: await idOf(bob), list: 1 })).toMatchObject({
      error: 'unknown_device',
    });
    await put(first, await write(first, [], list));
    expect(await bob.send('alice', payload(), { id, list: 1 })).toMatchObject({
      error: 'devices_changed',
      list: 2,
    });
    expect(await bob.send('alice', payload(), { id, list: 2 })).toMatchObject({
      error: 'unknown_device',
    });
    expect(await bob.send('bob', payload(), { id: await idOf(bob), list: 1 })).toMatchObject({
      error: 'devices_changed',
      list: 0,
    });
    bob.sendRaw({ type: 'send', ref: 'r', to: 'alice', payload: 'AA==', device: { id } });
    expect((await bob.next()).error).toBe('invalid_message');
    expect(count('messages')).toBe(0);
  });
});

it('a removed device loses its logins, connection, prekeys and waiting messages at once', async () => {
  const { first, second, list } = await startTwo('alice');
  const bob = await Client.start(address, 'bob');
  for (const client of [first, bob]) await client.connect();
  const id = second.deviceId ?? '';
  await bob.send('alice', payload(1), { id, list: 1 });
  await bob.send('alice', payload(2), { id: await idOf(first), list: 1 });
  await second.connect();
  const unused = await second.requestChallenge();
  const { socket } = second;
  if (!socket) throw new Error('Not connected');
  const closed = once(socket, 'close');
  await put(first, await write(first, [], list));

  expect((await closed)[0]).toBe(4001);
  expect((await second.request('GET', '/api/devices')).status).toBe(401);
  expect((await second.post('/api/prekeys', { oneTimePrekeys: [] })).status).toBe(401);
  await expect(second.connect()).rejects.toThrow('401');
  const again = { ...(await second.signChallenge(unused)), deviceId: id };
  expect((await second.post('/api/login', again)).status).toBe(401);
  expect(count(`devices WHERE removed_at IS NOT NULL AND signed_prekey IS NULL`)).toBe(1);
  // The first device and its message are not touched.
  expect(count('messages')).toBe(1);
  expect(count('one_time_prekeys')).toBe(2 + 1);
  expect((await first.request('GET', '/api/devices')).status).toBe(200);
  expect(logs).toContain('{"event":"device_list_saved","added":0,"removed":1}');
});

it('a device removed while its request is running gets nothing', async () => {
  const { first, second, list } = await startTwo('alice');
  const next = await write(first, [], list);
  const signature = await first.signAs(LIST_LABEL, Buffer.from(next));
  const prekeys = { oneTimePrekeys: await createPrekeys(10, 100) };
  const prekey = await second.newPrekey(5);
  const login = {
    ...(await second.signChallenge(await second.requestChallenge())),
    deviceId: second.deviceId,
  };
  await Promise.all([
    first.request('PUT', '/api/devices', { list: next, signature }),
    second.post('/api/prekeys', prekeys),
    second.request('PUT', '/api/signed-prekey', prekey),
    second.post('/api/login', login),
  ]);
  const removed = 'SELECT id FROM devices WHERE removed_at IS NOT NULL';
  expect(count('devices WHERE removed_at IS NOT NULL')).toBe(1);
  expect(count(`one_time_prekeys WHERE device_id IN (${removed})`)).toBe(0);
  expect(count(`sessions WHERE device_id IN (${removed})`)).toBe(0);
  expect(count('devices WHERE removed_at IS NOT NULL AND signed_prekey IS NOT NULL')).toBe(0);
});

it('a request that outlives its account cannot reach the next one', async () => {
  const alice = await Client.start(address, 'alice');
  const store = new Store(db, DEFAULT_CONFIG);
  const user = store.findUser('alice');
  const device = user && store.findDevice(user.id);
  if (!user || !device) throw new Error('No account');
  const body = await write(alice, []);
  const signature = new Uint8Array(64);
  const list = await readDeviceList(
    body,
    fromBase64(await alice.signAs(LIST_LABEL, Buffer.from(body))),
    user,
  );
  if (!list) throw new Error('Not valid');
  store.deleteUser(user);
  await Client.start(address, 'bob');
  // SQLite gives the number of the deleted account to the next one.
  expect(store.findUser('bob')?.id).toBe(user.id);
  expect(store.saveDeviceList(user.id, list, { body, signature }, 3)).toBe('outdated_list');
  expect(store.createSession(device.id, 1000, 1000)).toBeUndefined();
  expect(() => {
    store.addPrekeys(device.id, []);
  }).toThrow('removed');
});

describe('recovery after the first device was lost', () => {
  const RECOVERY_LABEL = 'e2ee-chat/v1/signature/recovery';

  /** An account that announced a recovery key, for which a client stands in. */
  async function startWithKey() {
    const key = await Client.create(address, 'alice');
    const { signingKey } = await key.identity();
    const alice = await startTwo('alice');
    const body = await write(alice.first, [alice.second], alice.list, { recovery: signingKey });
    expect((await put(alice.first, body))[0]).toBe(200);
    return { ...alice, key, body, next: await Client.create(address, 'alice') };
  }

  async function recover(next: Client, key: Client, body: string, changes: Changes = {}) {
    const registration = await next.registration(2);
    const claim = Buffer.concat([
      Buffer.from(hashOf(body), 'base64'),
      fromBase64(registration.identityKey),
      fromBase64(registration.signingKey),
      Buffer.from('alice'),
    ]);
    const signature = await key.signAs(RECOVERY_LABEL, claim);
    return next.post('/api/recovery', { registration, signature, ...changes });
  }

  it('warns the old devices with a last push, but not after a false proof', async () => {
    stop();
    await start(WITH_PUSH);
    const { first, second, key, body, next } = await startWithKey();
    await subscribe(first, 'first');
    await subscribe(second, 'second');
    expect((await recover(next, first, body)).status).toBe(403);
    expect(pushes).toEqual([]);
    expect((await recover(next, key, body)).status).toBe(200);
    expect(pushes.sort()).toEqual([pushAddress('first'), pushAddress('second')]);
    expect(count('push_subscriptions')).toBe(0);
  });

  it('moves the account to new keys, and shuts out every old device', async () => {
    const { first, second, key, body, next } = await startWithKey();
    const bob = await Client.start(address, 'bob');
    await bob.connect();
    await bob.send('alice', payload());
    const offered = await next.request('GET', '/api/recovery/alice');
    expect(await offered.json()).toMatchObject({ list: body });

    expect((await recover(next, key, body)).status).toBe(200);
    for (const old of [first, second]) {
      expect((await old.request('GET', '/api/devices')).status).toBe(401);
    }
    expect((await first.logIn()).status).toBe(401);
    const asked = second.post('/api/login/challenge', {
      username: 'alice',
      deviceId: second.deviceId,
    });
    expect(await errorOf(asked)).toEqual([404, 'unknown_device']);
    expect((await next.logIn()).status).toBe(200);
    // What waited was for the old devices only, and nobody can read it any more.
    expect(count('messages')).toBe(0);
    expect(await bob.fetchBundle('alice')).toMatchObject(await publicKeys(next));
    // The new device starts a list of its own.
    expect(await put(next, await write(next, []))).toEqual([200, { number: 1 }]);
    // Contacts can check that it was announced.
    const proof = await bob.request('GET', '/api/users/alice/recovery');
    expect(await proof.json()).toMatchObject({ list: body });
    expect(logs.join()).toContain('account_recovered');
  });

  it('gives the same answer again if the first one was lost', async () => {
    const { key, body, next } = await startWithKey();
    expect((await recover(next, key, body)).status).toBe(200);
    expect((await recover(next, key, body)).status).toBe(200);
    expect((await next.logIn()).status).toBe(200);
  });

  it('is refused without the announced key, for an older list, and without a key at all', async () => {
    const { first, second, list, key, body, next } = await startWithKey();
    expect(await errorOf(recover(next, first, body))).toEqual([403, 'recovery_refused']);
    expect(await errorOf(recover(next, key, list.body))).toEqual([403, 'recovery_refused']);
    const other = await Client.create(address, 'alice');
    const registration = await other.registration(2);
    // A proof for one set of keys is none for another.
    expect(await errorOf(recover(next, key, body, { registration }))).toEqual([
      403,
      'recovery_refused',
    ]);
    const bob = await Client.start(address, 'bob');
    expect(await put(bob, await write(bob, []))).toEqual([200, { number: 1 }]);
    const mallory = await Client.create(address, 'bob');
    const claim = {
      registration: await mallory.registration(2),
      signature: toBase64(payload().subarray(0, 64)),
    };
    expect(await errorOf(mallory.post('/api/recovery', claim))).toEqual([403, 'recovery_refused']);
    // Nothing has changed for anyone.
    for (const old of [first, second, bob]) expect((await old.logIn()).status).toBe(200);
    expect(await errorOf(bob.request('GET', '/api/users/alice/recovery'))).toEqual([
      404,
      'not_recovered',
    ]);
  });

  it('stops working after a newer list has replaced the key', async () => {
    const { first, second, key, body, next } = await startWithKey();
    const newer = await write(first, [second], { number: 2, body });
    expect((await put(first, newer))[0]).toBe(200);
    expect(await errorOf(recover(next, key, body))).toEqual([403, 'recovery_refused']);
    expect(await errorOf(recover(next, key, newer))).toEqual([403, 'recovery_refused']);
  });

  it('does not leave anything behind when the account is deleted later', async () => {
    const { key, body, next } = await startWithKey();
    await recover(next, key, body);
    await next.logIn();
    const signed = await next.signChallenge(await next.requestChallenge(), 'accountDeletion');
    const { challenge, signature } = signed;
    expect((await next.request('DELETE', '/api/account', { challenge, signature })).status).toBe(
      204,
    );
    expect(count('recoveries') + count('devices') + count('users')).toBe(0);
  });
});

it('one busy device does not use up the message limit of the others', async () => {
  stop();
  await start({
    devicesPerUser: 3,
    rateLimits: { ...DEFAULT_CONFIG.rateLimits, socketMessage: { max: 3, windowMs: 60_000 } },
  });
  const { first, second } = await startTwo('alice');
  await Client.start(address, 'bob');
  await first.connect();
  await second.connect();
  for (let index = 0; index < 3; index += 1) await first.send('bob', payload());
  expect((await first.send('bob', payload())).error).toBe('rate_limited');
  expect((await second.send('bob', payload())).type).toBe('queued');
});

describe('pushes to several devices', () => {
  beforeEach(async () => {
    stop();
    await start(WITH_PUSH);
  });

  it('reach only the device that a message is for', async () => {
    const { first, second } = await startTwo('alice');
    await subscribe(first, 'first');
    await subscribe(second, 'second');
    const bob = await Client.start(address, 'bob');
    await bob.connect();
    const device = { id: await idOf(second), list: 1 };
    const message = { type: 'send', ref: '1', to: 'alice', payload: toBase64(payload()), device };
    bob.sendRaw({ ...message, about: 'message' });
    expect(await bob.next()).toMatchObject({ type: 'queued' });
    expect(pushes).toEqual([pushAddress('second')]);
  });

  it('warn the others of a new device, and never a removed one', async () => {
    const { first, second, list } = await startTwo('alice');
    await subscribe(first, 'first');
    await subscribe(second, 'second');
    const third = await newDevice('alice');
    const longer = await write(first, [second, third], list);
    expect((await put(first, longer))[0]).toBe(200);
    // Not the one that did it.
    expect(pushes).toEqual([pushAddress('second')]);
    expect((await put(first, longer))[0]).toBe(200); // The same again is no news.
    expect(pushes).toHaveLength(1);

    await bringOnline(third);
    await subscribe(third, 'third');
    const without = await write(first, [third], { number: 2, body: longer });
    expect((await put(first, without))[0]).toBe(200);
    expect(pushes).toEqual([pushAddress('second'), pushAddress('third')]);
    expect(count('push_subscriptions')).toBe(2);
  });

  it('warn only those who want it', async () => {
    const { first, second, list } = await startTwo('alice');
    await subscribe(second, 'second', ['message']);
    await put(first, await write(first, [second, await newDevice('alice')], list));
    expect(pushes).toEqual([]);
  });
});
