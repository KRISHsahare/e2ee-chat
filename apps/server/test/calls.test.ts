/** Logins for the relay. The server learns nothing else about a call. */
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Config, DEFAULT_CONFIG } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { readEnvironment } from '../src/environment.ts';
import { createChatServer } from '../src/server.ts';
import { Client } from './client.ts';

const SECRET = 'a secret that only the relay and the server know';
const relay = {
  urls: ['turn:relay.example:3478', 'turns:relay.example:443?transport=tcp'],
  secret: SECRET,
};
const cleanups: (() => void)[] = [];
let logs: string[];

async function start(config: Partial<Config> = { relay }): Promise<string> {
  const db = openDatabase(':memory:');
  logs = [];
  const log = (event: string, fields?: object) => logs.push(JSON.stringify({ event, ...fields }));
  const server = createChatServer({ db, config, log });
  cleanups.push(() => {
    server.close();
    db.close();
  });
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  return `127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;
}

afterEach(() => {
  vi.useRealTimers();
  for (const cleanUp of cleanups.splice(0)) cleanUp();
});

const ask = async (client: Client, method: string, path: string) => {
  const response = await client.request(method, path);
  return [response.status, (await response.json()) as unknown] as const;
};

describe('a login for the relay', () => {
  it('is one that coturn understands, ends by itself, and names nobody', async () => {
    const address = await start();
    const alice = await Client.start(address, 'alice');
    logs.length = 0;
    const [status, body] = await ask(alice, 'POST', '/api/calls/relay');
    const { username, credential, ...rest } = body as { username: string; credential: string };
    expect(status).toBe(200);
    expect(rest).toEqual({ urls: relay.urls });
    expect(username).toMatch(/^\d{10}:[0-9a-f]{16}$/);
    const hours = (Number(username.split(':')[0]) * 1000 - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(5.9);
    expect(hours).toBeLessThanOrEqual(6);
    expect(credential).toBe(createHmac('sha1', SECRET).update(username).digest('base64'));
    // Neither who asked, nor what they got.
    expect(logs).toEqual(['{"event":"relay_login"}']);
  });

  it('has the same name for all logins of an account, so that the relay can limit them', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 25, 5, 30), toFake: ['Date'] });
    const address = await start();
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    const name = async (client: Client) => {
      const [, body] = await ask(client, 'POST', '/api/calls/relay');
      return (body as { username: string }).username.split(':')[1];
    };
    const first = await name(alice);
    vi.setSystemTime(Date.UTC(2026, 11, 25, 5, 50));
    expect(await name(alice)).toBe(first);
    expect(await name(bob)).not.toBe(first);
    // The relay cannot follow anybody for longer than a login lasts.
    vi.setSystemTime(Date.UTC(2026, 11, 25, 6, 10));
    expect(await name(alice)).not.toBe(first);
  });

  it('is only for those who are logged in, and not without end', async () => {
    const rateLimits = { ...DEFAULT_CONFIG.rateLimits, relay: { max: 1, windowMs: 60_000 } };
    const address = await start({ relay, rateLimits });
    const stranger = await Client.create(address, 'nobody');
    expect(await ask(stranger, 'POST', '/api/calls/relay')).toEqual([
      401,
      { error: 'not_logged_in' },
    ]);
    const alice = await Client.start(address, 'alice');
    expect((await ask(alice, 'POST', '/api/calls/relay'))[0]).toBe(200);
    expect(await ask(alice, 'POST', '/api/calls/relay')).toEqual([429, { error: 'rate_limited' }]);
  });
});

describe('calls', () => {
  it('are off until someone turns them on, and then the page may ask for the camera', async () => {
    expect(DEFAULT_CONFIG.relay).toBeNull();
    for (const [config, isOn] of [
      [{}, false],
      [{ relay }, true],
    ] as const) {
      const alice = await Client.start(await start(config), 'alice');
      expect(await ask(alice, 'GET', '/api/calls')).toEqual([200, { isOn }]);
      const policy = (await alice.request('GET', '/health')).headers.get('permissions-policy');
      expect(policy).toContain(isOn ? 'camera=(self)' : 'camera=()');
      const [status] = await ask(alice, 'POST', '/api/calls/relay');
      expect(status).toBe(isOn ? 200 : 403);
    }
  });

  it('cannot be turned on together with linked devices, which they do not know yet', async () => {
    await expect(start({ relay, devicesPerUser: 3 })).rejects.toThrow('CALLS');
  });

  it('are turned on by the settings, and never by half of them', () => {
    const complete = {
      CALLS: 'on',
      RELAY_URLS: 'turn:relay.example:3478, turns:relay.example:443?transport=tcp',
      RELAY_SECRET: SECRET,
    };
    expect(readEnvironment({}).config.relay).toBeNull();
    expect(readEnvironment(complete).config.relay).toEqual(relay);
    // With everything else ready, it is still a decision.
    expect(readEnvironment({ OFFLINE_PAGES: 'off' }).config.offlinePages).toBe(false);
    expect(readEnvironment({ ...complete, CALLS: undefined }).config.relay).toBeNull();
    expect(readEnvironment({ ...complete, CALLS: 'off' }).config.relay).toBeNull();
    for (const env of [
      { ...complete, CALLS: 'yes' },
      { ...complete, RELAY_URLS: '' },
      { ...complete, RELAY_URLS: 'https://relay.example' },
      { ...complete, RELAY_URLS: 'stun:relay.example' },
      { ...complete, RELAY_SECRET: 'short' },
      { ...complete, RELAY_SECRET: undefined },
    ]) {
      expect(() => readEnvironment(env)).toThrow(/CALLS|RELAY/);
    }
  });

  it('large groups are off unless asked for, and only then more messages are allowed', () => {
    for (const env of [{}, { LARGE_GROUPS: 'off' }]) {
      expect(readEnvironment(env).config).not.toHaveProperty('largeGroups');
      expect(readEnvironment(env).config).not.toHaveProperty('rateLimits');
    }
    const { config } = readEnvironment({ LARGE_GROUPS: 'on' });
    expect(config).toMatchObject({
      largeGroups: true,
      rateLimits: {
        socketMessage: { max: 2000 },
        bundle: { max: 150 },
        oneTimePrekey: { max: 10 },
      },
    });
    expect(() => readEnvironment({ LARGE_GROUPS: 'yes' })).toThrow('LARGE_GROUPS');
  });
});
