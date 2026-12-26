/** The mailbox through which a new device is linked. The server never sees what is in it. */
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { deviceIdOf, openDeviceList, proveDevice, signDeviceList } from '@e2ee-chat/crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Config, DEFAULT_CONFIG, LIMITS } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { deviceIdOf as serverDeviceIdOf, readDeviceList } from '../src/device-list.ts';
import { LinkMailbox } from '../src/link-mailbox.ts';
import { type ChatServer, createChatServer } from '../src/server.ts';
import { Client, fromBase64, toBase64 } from './client.ts';

let server: ChatServer;
let db: DatabaseSync;
let address: string;
let logs: string[];

async function start(config: Partial<Config> = { devicesPerUser: 3 }): Promise<void> {
  db = openDatabase(':memory:');
  logs = [];
  server = createChatServer({
    db,
    config,
    log: (event, fields) => logs.push(JSON.stringify({ event, ...fields })),
  });
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  address = `127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;
}

function stop(): void {
  server.close();
  db.close();
}

beforeEach(() => start());
afterEach(() => {
  vi.useRealTimers();
  stop();
});

const newId = () => randomBytes(16).toString('hex');
const text = (value: string) => toBase64(new TextEncoder().encode(value));

async function ask(client: Client, method: string, path: string, body?: unknown) {
  const response = await client.request(method, `/api/links${path}`, body);
  const answer = await response.text();
  return [response.status, (answer ? JSON.parse(answer) : null) as unknown] as const;
}

const refusal = (status: number, error: string) => [status, { error }];

describe('the mailbox', () => {
  it('passes each of the four messages on, to someone without an account too', async () => {
    const alice = await Client.start(address, 'alice');
    const device = await Client.create(address, 'alice');
    const id = newId();
    const [status, created] = await ask(alice, 'POST', '', { id, offer: text('offer') });
    expect(status).toBe(201);
    const { expiresAt } = created as { expiresAt: number };
    expect(expiresAt - Date.now()).toBeGreaterThan(290_000);
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(300_000);

    expect(await ask(device, 'GET', `/${id}/offer`)).toEqual([
      200,
      { message: text('offer'), expiresAt },
    ]);
    expect(await ask(alice, 'GET', `/${id}/request`)).toEqual([200, { message: null, expiresAt }]);
    expect(await ask(device, 'PUT', `/${id}/request`, { message: text('request') })).toEqual([
      204,
      null,
    ]);
    expect(await ask(alice, 'GET', `/${id}/request`)).toMatchObject([
      200,
      { message: text('request') },
    ]);
    expect((await ask(alice, 'PUT', `/${id}/answer`, { message: text('answer') }))[0]).toBe(204);
    expect(await ask(device, 'GET', `/${id}/answer`)).toMatchObject([
      200,
      { message: text('answer') },
    ]);
    expect((await ask(device, 'PUT', `/${id}/done`, { message: text('done') }))[0]).toBe(204);
    expect(await ask(alice, 'GET', `/${id}/done`)).toMatchObject([200, { message: text('done') }]);
  });

  it('takes each message once, but forgives the same one again', async () => {
    const alice = await Client.start(address, 'alice');
    const [device, thief] = [await Client.create(address, 'x'), await Client.create(address, 'y')];
    const id = newId();
    await ask(alice, 'POST', '', { id, offer: text('offer') });
    const mine = { message: text('mine') };
    expect((await ask(device, 'PUT', `/${id}/request`, mine))[0]).toBe(204);
    expect((await ask(device, 'PUT', `/${id}/request`, mine))[0]).toBe(204);
    expect(await ask(thief, 'PUT', `/${id}/request`, { message: text('theirs') })).toEqual(
      refusal(409, 'link_used'),
    );
    expect(await ask(alice, 'GET', `/${id}/request`)).toMatchObject([200, mine]);
  });

  it('keeps the order, and takes the answer only from who started it', async () => {
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    const device = await Client.create(address, 'alice');
    const id = newId();
    await ask(alice, 'POST', '', { id, offer: text('offer') });
    const message = { message: text('x') };
    expect(await ask(alice, 'PUT', `/${id}/answer`, message)).toEqual(refusal(409, 'link_order'));
    expect(await ask(device, 'PUT', `/${id}/done`, message)).toEqual(refusal(409, 'link_order'));
    await ask(device, 'PUT', `/${id}/request`, message);
    expect(await ask(device, 'PUT', `/${id}/answer`, message)).toEqual(
      refusal(401, 'not_logged_in'),
    );
    expect(await ask(bob, 'PUT', `/${id}/answer`, message)).toEqual(refusal(404, 'unknown_link'));
    expect(await ask(device, 'PUT', `/${id}/offer`, message)).toEqual(
      refusal(400, 'invalid_request'),
    );
  });

  it('ends after five minutes, and the answer gives five more', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const alice = await Client.start(address, 'alice');
    const [first, second] = [newId(), newId()];
    await ask(alice, 'POST', '', { id: first, offer: text('offer') });
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
    expect(await ask(alice, 'GET', `/${first}/offer`)).toEqual(refusal(404, 'unknown_link'));
    const late = { message: text('late') };
    expect(await ask(alice, 'PUT', `/${first}/request`, late)).toEqual(
      refusal(404, 'unknown_link'),
    );

    await ask(alice, 'POST', '', { id: second, offer: text('offer') });
    vi.setSystemTime(Date.now() + 4 * 60_000);
    await ask(alice, 'PUT', `/${second}/request`, late);
    await ask(alice, 'PUT', `/${second}/answer`, late);
    vi.setSystemTime(Date.now() + 4 * 60_000);
    expect((await ask(alice, 'GET', `/${second}/answer`))[0]).toBe(200);
    // Repeating the answer gives no more time.
    await ask(alice, 'PUT', `/${second}/answer`, late);
    vi.setSystemTime(Date.now() + 61_000);
    expect(await ask(alice, 'GET', `/${second}/answer`)).toEqual(refusal(404, 'unknown_link'));
  });

  it('can be cancelled by either side, and then nothing is left', async () => {
    const alice = await Client.start(address, 'alice');
    const device = await Client.create(address, 'alice');
    for (const who of [alice, device]) {
      const id = newId();
      await ask(alice, 'POST', '', { id, offer: text('offer') });
      expect(await ask(who, 'DELETE', `/${id}`)).toEqual([204, null]);
      expect(await ask(who, 'DELETE', `/${id}`)).toEqual([204, null]);
      expect(await ask(device, 'GET', `/${id}/offer`)).toEqual(refusal(404, 'unknown_link'));
    }
  });

  it('has one for each user, and nobody can take over an ID', async () => {
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    const [first, second] = [newId(), newId()];
    await ask(alice, 'POST', '', { id: first, offer: text('first') });
    expect(await ask(bob, 'POST', '', { id: first, offer: text('false') })).toEqual(
      refusal(409, 'link_used'),
    );
    expect(await ask(alice, 'POST', '', { id: first, offer: text('again') })).toEqual(
      refusal(409, 'link_used'),
    );
    expect(await ask(bob, 'GET', `/${first}/offer`)).toMatchObject([
      200,
      { message: text('first') },
    ]);
    // Otherwise a page that was reloaded would have to wait for five minutes.
    expect((await ask(alice, 'POST', '', { id: second, offer: text('second') }))[0]).toBe(201);
    expect(await ask(alice, 'GET', `/${first}/offer`)).toEqual(refusal(404, 'unknown_link'));
  });

  it('ends with the account and with a restart', async () => {
    const alice = await Client.start(address, 'alice');
    const id = newId();
    await ask(alice, 'POST', '', { id, offer: text('offer') });
    const signed = await alice.signChallenge(await alice.requestChallenge(), 'accountDeletion');
    const { challenge, signature } = signed;
    const deleted = await alice.request('DELETE', '/api/account', { challenge, signature });
    expect(deleted.status).toBe(204);
    expect(await ask(alice, 'GET', `/${id}/offer`)).toEqual(refusal(404, 'unknown_link'));

    const bob = await Client.start(address, 'bob');
    await ask(bob, 'POST', '', { id, offer: text('offer') });
    stop();
    await start();
    bob.address = address;
    expect(await ask(bob, 'GET', `/${id}/offer`)).toEqual(refusal(404, 'unknown_link'));
  });

  it('is closed as long as linking is off', async () => {
    stop();
    await start({});
    const alice = await Client.start(address, 'alice');
    expect(await ask(alice, 'GET', '')).toEqual([200, { isOn: false }]);
    expect(await ask(alice, 'POST', '', { id: newId(), offer: text('x') })).toEqual(
      refusal(403, 'linking_off'),
    );
    const policy = (await alice.request('GET', '/health')).headers.get('permissions-policy');
    expect(policy).toContain('camera=()');
    expect(DEFAULT_CONFIG.devicesPerUser).toBe(1);
  });

  it('tells anyone that linking is on, and then the page may ask for the camera', async () => {
    const stranger = await Client.create(address, 'x');
    expect(await ask(stranger, 'GET', '')).toEqual([200, { isOn: true }]);
    const policy = (await stranger.request('GET', '/health')).headers.get('permissions-policy');
    expect(policy).toContain('camera=(self)');
  });

  it('refuses what is not valid, strangers, and too much', async () => {
    const stranger = await Client.create(address, 'x');
    const id = newId();
    const offer = text('offer');
    expect(await ask(stranger, 'POST', '', { id, offer })).toEqual(refusal(401, 'not_logged_in'));
    const alice = await Client.start(address, 'alice');
    for (const body of [
      {},
      { id: 'short', offer },
      { id: id.toUpperCase() + 'Z', offer },
      { id, offer: '' },
      { id, offer: 'not base64!' },
      { id, offer, more: 1 },
      { id, offer: toBase64(new Uint8Array(LIMITS.linkMessageBytes + 1)) },
    ]) {
      expect(await ask(alice, 'POST', '', body)).toEqual(refusal(400, 'invalid_request'));
    }
    expect((await ask(alice, 'GET', `/${id}/secret`))[0]).toBe(400);
    let last: readonly [number, unknown] = [0, null];
    for (let index = 0; index < DEFAULT_CONFIG.rateLimits.link.max; index += 1) {
      last = await ask(stranger, 'GET', `/${newId()}/offer`);
      if (last[0] === 429) break;
    }
    expect(last).toEqual(refusal(429, 'rate_limited'));
  });

  it('cannot be started by a linked device', async () => {
    const alice = await Client.start(address, 'alice');
    const { list, device } = await linkedList(alice);
    await alice.request('PUT', '/api/devices', list);
    expect((await device.logIn()).status).toBe(200);
    expect(await ask(device, 'POST', '', { id: newId(), offer: text('x') })).toEqual(
      refusal(403, 'not_first_device'),
    );
  });

  it('writes no ID and no content into the log', async () => {
    const alice = await Client.start(address, 'alice');
    const id = newId();
    await ask(alice, 'POST', '', { id, offer: text('offer') });
    await ask(alice, 'PUT', `/${id}/request`, { message: text('request') });
    await ask(alice, 'DELETE', `/${id}`);
    const lines = logs.filter((line) => line.includes('link'));
    expect(lines).toEqual(['{"event":"link_started"}', '{"event":"link_ended"}']);
  });

  it('has room for a limited number', () => {
    const mailbox = new LinkMailbox(1000, 2);
    const message = new Uint8Array(1);
    expect(mailbox.create(1, 'a', message, 0)).toBe(1000);
    expect(mailbox.create(2, 'b', message, 0)).toBe(1000);
    expect(mailbox.create(3, 'c', message, 0)).toBe('server_full');
    expect(mailbox.create(1, 'd', message, 0)).toBe(1000);
    expect(mailbox.create(3, 'c', message, 1001)).toBe(2001);
  });
});

/** Made with the code of the app, so this also shows that both sides agree on every byte. */
async function linkedList(alice: Client) {
  const device = await Client.create(address, 'alice');
  const identityOf = async (client: Client) => {
    const keys = await client.identity();
    return {
      identityKey: fromBase64(keys.identityKey),
      signingKey: fromBase64(keys.signingKey),
      identityKeySignature: fromBase64(keys.identityKeySignature),
    };
  };
  const [account, linked] = [await identityOf(alice), await identityOf(device)];
  device.deviceId = await deviceIdOf(linked);
  const owner = { username: 'alice', identity: account };
  const entry = async (client: Client, identity: typeof account) => ({
    identity,
    proof: await proveDevice(client.signingPrivateKey, 'alice', account.signingKey),
    addedAt: Date.now(),
  });
  const signed = await signDeviceList(alice.signingPrivateKey, owner, {
    number: 1,
    previous: null,
    at: Date.now(),
    devices: [await entry(alice, account), await entry(device, linked)],
  });
  return {
    device,
    owner,
    signed,
    list: { list: signed.body, signature: toBase64(signed.signature) },
  };
}

it('lists of the app and of the server are the same', async () => {
  const alice = await Client.start(address, 'alice');
  const { list, owner, signed, device } = await linkedList(alice);
  const read = await readDeviceList(signed.body, signed.signature, {
    username: 'alice',
    ...owner.identity,
  });
  const opened = await openDeviceList(owner, signed);
  expect(read?.devices.map(({ id }) => Buffer.from(id).toString('hex'))).toEqual(
    opened.devices.map(({ id }) => id),
  );
  const { identityKey, signingKey } = owner.identity;
  expect(Buffer.from(serverDeviceIdOf(identityKey, signingKey)).toString('hex')).toBe(
    opened.devices[0]?.id,
  );
  expect((await alice.request('PUT', '/api/devices', list)).status).toBe(200);
  const own = (await (await alice.request('GET', '/api/devices')).json()) as { limit: number };
  expect(own.limit).toBe(3);
  expect((await device.logIn()).status).toBe(200);
});
