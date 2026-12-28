import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { brotliCompressSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Config, DEFAULT_CONFIG, LIMITS } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import type { ChatServer } from '../src/server.ts';
import { createChatServer } from '../src/server.ts';
import { Client, createPrekeys, fromBase64, toBase64 } from './client.ts';

const running: { server: ChatServer; db: DatabaseSync }[] = [];
let logs: string[];
let db: DatabaseSync;
let address: string;

async function startServer(config: Partial<Config> = {}): Promise<void> {
  db = openDatabase(':memory:');
  logs = [];
  const server = createChatServer({
    db,
    config,
    log: (event, fields) => logs.push(JSON.stringify({ event, ...fields })),
  });
  running.push({ server, db });
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  address = `127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;
}

beforeEach(() => startServer());

afterEach(() => {
  for (const { server, db: database } of running.splice(0)) {
    server.close();
    if (database.isOpen) database.close();
  }
});

const count = (table: string) =>
  (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
const randomPayload = () => crypto.getRandomValues(new Uint8Array(100));

describe('health', () => {
  it('reports whether the database works', async () => {
    const health = () => fetch(`http://${address}/health`);
    expect((await health()).status).toBe(200);
    db.close();
    expect((await health()).status).toBe(503);
  });
});

describe('registration', () => {
  it('saves a user and refuses to register the name twice', async () => {
    const alice = await Client.create(address, 'alice');
    expect((await alice.post('/api/register', await alice.registration(3))).status).toBe(201);
    expect(count('one_time_prekeys')).toBe(3);

    const impostor = await Client.create(address, 'alice');
    const refused = await impostor.post('/api/register', await impostor.registration());
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: 'username_taken' });
    expect(count('users')).toBe(1);
    expect(count('one_time_prekeys')).toBe(3);
  });

  it('refuses anything that is not the expected public data', async () => {
    const alice = await Client.create(address, 'alice');
    const valid = await alice.registration(2);
    const { signingKey: otherKey } = await (await Client.create(address, 'other')).registration();
    const offCurve = fromBase64(valid.identityKey);
    offCurve[64] = (offCurve[64] ?? 0) ^ 1;
    const [firstPrekey] = valid.oneTimePrekeys;

    const invalid: Record<string, unknown> = {
      'private key field': { ...valid, privateKey: 'AAAA' },
      'nested private key field': { ...valid, signedPrekey: { ...valid.signedPrekey, d: 'AAAA' } },
      'username characters': { ...valid, username: 'Alice!' },
      'username type': { ...valid, username: { $ne: '' } },
      'key off the curve': { ...valid, identityKey: toBase64(offCurve) },
      'key length': { ...valid, identityKey: toBase64(new Uint8Array(64)) },
      'invalid base64': { ...valid, identityKey: `${valid.identityKey.slice(0, -1)}!` },
      'swapped signing key': { ...valid, signingKey: otherKey },
      'swapped identity key': { ...valid, identityKey: otherKey },
      'swapped signed prekey': {
        ...valid,
        signedPrekey: { ...valid.signedPrekey, publicKey: otherKey },
      },
      'signature for another purpose': {
        ...valid,
        signedPrekey: {
          keyId: 1,
          publicKey: valid.identityKey,
          signature: valid.identityKeySignature,
        },
      },
      'repeated prekey ID': { ...valid, oneTimePrekeys: [firstPrekey, firstPrekey] },
      'too many prekeys': {
        ...valid,
        oneTimePrekeys: Array.from({ length: LIMITS.prekeysPerUpload + 1 }, (_, keyId) => ({
          ...firstPrekey,
          keyId,
        })),
      },
    };
    for (const [name, body] of Object.entries(invalid)) {
      expect((await alice.post('/api/register', body)).status, name).toBe(400);
    }
    expect(count('users')).toBe(0);
    expect((await alice.post('/api/register', valid)).status).toBe(201);
  });

  it('refuses large bodies and other origins', async () => {
    const alice = await Client.create(address, 'alice');
    const large = await alice.post('/api/register', { username: 'x'.repeat(LIMITS.httpBodyBytes) });
    expect(large.status).toBe(413);
    const foreign = await alice.post('/api/register', await alice.registration(), {
      Origin: 'https://evil.example',
    });
    expect(foreign.status).toBe(403);
  });
});

describe('login', () => {
  it('works with the right key and sets a protected cookie', async () => {
    const alice = await Client.start(address, 'alice', 2);
    const response = await alice.logIn();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      username: 'alice',
      sessionId: expect.any(String) as string,
      deviceId: expect.stringMatching(/^[0-9a-f]{32}$/) as string,
      signedPrekeyId: 1,
      oneTimePrekeysRemaining: 2,
      pushKey: null,
      largeGroups: false,
    });
    expect(response.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Strict/);

    // The database holds only a hash of the token.
    const token = alice.cookie.split('=')[1] ?? '';
    expect(token).toHaveLength(43);
    expect(JSON.stringify(db.prepare('SELECT * FROM sessions').all())).not.toContain(token);
  });

  it('uses Secure cookies when every origin is HTTPS', async () => {
    await startServer({ allowedOrigins: ['https://chat.example'] });
    const alice = await Client.create(address, 'alice');
    const headers = { Origin: 'https://chat.example' };
    await alice.post('/api/register', await alice.registration(), headers);
    const challenge = (await (
      await alice.post('/api/login/challenge', { username: 'alice' }, headers)
    ).json()) as { challenge: string };
    const login = await alice.post(
      '/api/login',
      await alice.signChallenge(challenge.challenge),
      headers,
    );
    expect(login.headers.get('set-cookie')).toMatch(/^__Host-session=.*Secure/);
  });

  it('refuses to start with HTTP and HTTPS origins together', async () => {
    // One forgotten development origin would otherwise turn off Secure cookies for everyone.
    const allowedOrigins = ['https://chat.example', 'http://localhost:5173'];
    await expect(startServer({ allowedOrigins })).rejects.toThrow('HTTPS');
  });

  it('accepts a challenge only once', async () => {
    const alice = await Client.start(address, 'alice');
    const body = await alice.signChallenge(await alice.requestChallenge());
    expect((await alice.post('/api/login', body)).status).toBe(200);
    expect((await alice.post('/api/login', body)).status).toBe(401);
  });

  it('accepts a challenge only once when two logins race', async () => {
    const alice = await Client.start(address, 'alice');
    const body = await alice.signChallenge(await alice.requestChallenge());
    const responses = await Promise.all([
      alice.post('/api/login', body),
      alice.post('/api/login', body),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 401]);
  });

  it('uses up a challenge even when the signature is wrong', async () => {
    const alice = await Client.start(address, 'alice');
    const body = await alice.signChallenge(await alice.requestChallenge());
    const wrong = { ...body, signature: toBase64(new Uint8Array(64)) };
    expect((await alice.post('/api/login', wrong)).status).toBe(401);
    expect((await alice.post('/api/login', body)).status).toBe(401);
  });

  it('refuses an expired challenge', async () => {
    await startServer({ challengeLifetimeMs: 0 });
    const alice = await Client.create(address, 'alice');
    await alice.post('/api/register', await alice.registration());
    expect((await alice.logIn()).status).toBe(401);
  });

  it("refuses another user's key, another user's challenge and invented challenges", async () => {
    const alice = await Client.start(address, 'alice');
    const mallory = await Client.start(address, 'mallory');
    const forAlice = await mallory.signChallenge(await alice.requestChallenge());
    const forMallory = await alice.signChallenge(await mallory.requestChallenge());
    const invented = await alice.signChallenge(toBase64(new Uint8Array(32)));
    for (const body of [{ ...forAlice, username: 'alice' }, forMallory, invented]) {
      expect((await alice.post('/api/login', body)).status).toBe(401);
    }
  });

  it('ends the session and its connections on logout', async () => {
    const alice = await Client.start(address, 'alice');
    await alice.connect();
    if (!alice.socket) throw new Error('Not connected');
    const closed = once(alice.socket, 'close');
    expect((await alice.post('/api/logout')).status).toBe(204);
    expect((await closed)[0]).toBe(4001);
    expect((await alice.post('/api/logout')).status).toBe(401);
  });
});

describe('prekeys', () => {
  it('issues each one-time prekey once, then keeps working without them', async () => {
    const alice = await Client.start(address, 'alice');
    const bob = await Client.start(address, 'bob', 5);

    const bundles = await Promise.all(Array.from({ length: 8 }, () => alice.fetchBundle('bob')));
    const issued = bundles.flatMap(({ oneTimePrekey }) => (oneTimePrekey ? [oneTimePrekey] : []));
    expect(issued).toHaveLength(5);
    expect(new Set(issued.map((prekey) => prekey.publicKey)).size).toBe(5);

    const empty = await alice.fetchBundle('bob');
    expect(empty.oneTimePrekey).toBeNull();
    expect(empty.signedPrekey.publicKey).toBe(bundles[0]?.signedPrekey.publicKey);
    expect(bob.username).toBe(empty.username);
  });

  it('tells the owner how many are left, on connecting and after each use', async () => {
    const alice = await Client.start(address, 'alice');
    const bob = await Client.start(address, 'bob', 3);
    await bob.connect();
    await alice.fetchBundle('bob');
    await alice.fetchBundle('bob');
    await bob.settle();
    expect(bob.prekeyNotices).toEqual([3, 2, 1]);
  });

  it('gives one user only a few one-time prekeys of another', async () => {
    const [alice, carol] = [
      await Client.start(address, 'alice'),
      await Client.start(address, 'carol'),
    ];
    await Client.start(address, 'bob', 20);
    const { max } = DEFAULT_CONFIG.rateLimits.oneTimePrekey;
    const bundles = [];
    for (let index = 0; index <= max; index++) bundles.push(await alice.fetchBundle('bob'));
    expect(bundles.map(({ oneTimePrekey }) => oneTimePrekey !== null)).toEqual([
      ...Array<boolean>(max).fill(true),
      false,
    ]);
    expect((await carol.fetchBundle('bob')).oneTimePrekey).not.toBeNull();
  });

  it('accepts new prekeys but never an old one again', async () => {
    const alice = await Client.start(address, 'alice', 1);
    const { oneTimePrekey: used } = await alice.fetchBundle('alice');
    const fresh = await createPrekeys(10, 2);

    const sameKeyNewId = { oneTimePrekeys: [...fresh, { ...used, keyId: 99 }] };
    expect((await alice.post('/api/prekeys', sameKeyNewId)).status).toBe(409);
    expect((await alice.post('/api/prekeys', { oneTimePrekeys: [used] })).status).toBe(409);
    expect((await alice.fetchBundle('alice')).oneTimePrekey).toBeNull();

    const added = await alice.post('/api/prekeys', { oneTimePrekeys: fresh });
    expect(added.status).toBe(201);
    expect(await added.json()).toEqual({ oneTimePrekeysRemaining: 2 });
  });

  it('requires login', async () => {
    const alice = await Client.start(address, 'alice');
    alice.cookie = 'session=wrong';
    expect((await alice.post('/api/users/alice/bundle')).status).toBe(401);
    expect((await alice.post('/api/prekeys', { oneTimePrekeys: [] })).status).toBe(401);
    expect(count('one_time_prekeys')).toBe(1);
  });

  it('returns 404 for an unknown user', async () => {
    const alice = await Client.start(address, 'alice');
    expect((await alice.post('/api/users/nobody/bundle')).status).toBe(404);
  });
});

describe('WebSocket connections', () => {
  it('refuses a missing login and other origins', async () => {
    const alice = await Client.start(address, 'alice');
    await expect(alice.connect({ Cookie: '' })).rejects.toThrow('401');
    await expect(alice.connect({ Origin: 'https://evil.example' })).rejects.toThrow('403');
    await expect(alice.connect({ Origin: '' })).rejects.toThrow('403');
    await alice.connect();
  });

  it('closes when the session expires', async () => {
    await startServer({ sessionLifetimeMs: 200 });
    const alice = await Client.start(address, 'alice');
    await alice.connect();
    if (!alice.socket) throw new Error('Not connected');
    expect((await once(alice.socket, 'close'))[0]).toBe(4001);
    await expect(alice.connect()).rejects.toThrow('401');
  });

  it('limits connections per user', async () => {
    const alice = await Client.start(address, 'alice');
    for (let i = 0; i < LIMITS.connectionsPerDevice; i++) await alice.connect();
    await expect(alice.connect()).rejects.toThrow('429');
  });
});

describe('messages', () => {
  it('forwards opaque data both ways between online clients', async () => {
    const alice = await Client.start(address, 'alice');
    const bob = await Client.start(address, 'bob');
    await Promise.all([alice.connect(), bob.connect()]);

    for (const [from, to] of [
      [alice, bob],
      [bob, alice],
    ] as const) {
      const payload = randomPayload();
      const queued = await from.send(to.username, payload);
      expect(queued.type).toBe('queued');
      expect(await to.next()).toMatchObject({
        type: 'message',
        id: queued.id,
        from: from.username,
        payload: toBase64(payload),
      });
    }
  });

  it('takes the sender from the session and refuses a claimed sender', async () => {
    const mallory = await Client.start(address, 'mallory');
    const bob = await Client.start(address, 'bob');
    await Promise.all([mallory.connect(), bob.connect()]);
    const send = { type: 'send', ref: '1', to: 'bob', payload: toBase64(randomPayload()) };

    for (const claim of [{ from: 'alice' }, { sender: 'alice' }, { senderId: 1 }]) {
      mallory.sendRaw({ ...send, ...claim });
      expect(await mallory.next()).toEqual({ type: 'error', error: 'invalid_message' });
    }
    expect(count('messages')).toBe(0);

    mallory.sendRaw(send);
    await mallory.next();
    expect((await bob.next()).from).toBe('mallory');
  });

  it('delivers offline messages in order and deletes them only when acknowledged', async () => {
    const alice = await Client.start(address, 'alice');
    const bob = await Client.start(address, 'bob');
    await alice.connect();
    const payloads = [randomPayload(), randomPayload(), randomPayload()];
    for (const payload of payloads) await alice.send('bob', payload);
    expect(count('messages')).toBe(3);

    // Bob receives everything but disconnects without acknowledging, so nothing is lost.
    await bob.connect();
    const first = [await bob.next(), await bob.next(), await bob.next()];
    expect(first.map((message) => message.payload)).toEqual(payloads.map(toBase64));
    await bob.disconnect();
    expect(count('messages')).toBe(3);

    await bob.connect();
    for (const expected of first) {
      const message = await bob.next();
      expect(message).toEqual(expected);
      bob.ack(message);
    }
    expect(await bob.settle()).toBe(0);
    expect(count('messages')).toBe(0);

    await bob.disconnect();
    await bob.connect();
    expect(await bob.settle()).toBe(0);
  });

  it('delivers a queue longer than the unacknowledged limit', async () => {
    const alice = await Client.start(address, 'alice');
    const bob = await Client.start(address, 'bob');
    await alice.connect();
    const total = LIMITS.unacknowledged + 10;
    for (let i = 0; i < total; i++) await alice.send('bob', new Uint8Array([i]));

    await bob.connect();
    expect(await bob.settle()).toBe(LIMITS.unacknowledged);
    for (let i = 0; i < total; i++) {
      const message = await bob.next();
      expect(message.payload).toBe(toBase64(new Uint8Array([i])));
      bob.ack(message);
    }
    expect(await bob.settle()).toBe(0);
    expect(count('messages')).toBe(0);
  });

  it('delivers new messages after the queue has been emptied', async () => {
    const alice = await Client.start(address, 'alice');
    const bob = await Client.start(address, 'bob');
    await Promise.all([alice.connect(), bob.connect()]);
    for (let i = 0; i < 3; i++) {
      await alice.send('bob', new Uint8Array([i]));
      const message = await bob.next();
      expect(message.payload).toBe(toBase64(new Uint8Array([i])));
      bob.ack(message);
      expect(await bob.settle()).toBe(0);
    }
  });

  it("does not let anyone else acknowledge a user's message", async () => {
    const alice = await Client.start(address, 'alice');
    await Client.start(address, 'bob');
    await alice.connect();
    const queued = await alice.send('bob', randomPayload());
    alice.ack(queued);
    await alice.settle();
    expect(count('messages')).toBe(1);
  });

  it('refuses invalid messages and unknown recipients, and keeps the connection', async () => {
    const alice = await Client.start(address, 'alice');
    await alice.connect();
    const send = { type: 'send', ref: '1', to: 'alice', payload: 'AAAA' };
    const tooLarge = toBase64(new Uint8Array(LIMITS.payloadBytes + 1));
    for (const message of [
      'not json',
      'null',
      {},
      { ...send, payload: 'not base64!' },
      { ...send, payload: '' },
      { ...send, payload: tooLarge },
      { ...send, text: 'plaintext by mistake' },
    ]) {
      alice.sendRaw(message);
      expect(await alice.next()).toEqual({ type: 'error', error: 'invalid_message' });
    }
    alice.sendRaw({ ...send, to: 'nobody' });
    expect(await alice.next()).toEqual({ type: 'error', ref: '1', error: 'unknown_user' });
    expect(count('messages')).toBe(0);
  });

  it('accepts a payload of the maximum size and disconnects oversized frames', async () => {
    const alice = await Client.start(address, 'alice');
    await alice.connect();
    expect((await alice.send('alice', new Uint8Array(LIMITS.payloadBytes))).type).toBe('queued');
    if (!alice.socket) throw new Error('Not connected');
    const closed = once(alice.socket, 'close');
    alice.sendRaw('x'.repeat(LIMITS.frameBytes + 1));
    expect((await closed)[0]).toBe(1009);
  });

  it('limits how many messages one sender can queue for a recipient', async () => {
    const socketMessage = { max: 10_000, windowMs: 60_000 };
    await startServer({ rateLimits: { ...DEFAULT_CONFIG.rateLimits, socketMessage } });
    const alice = await Client.start(address, 'alice');
    await Client.start(address, 'bob');
    await alice.connect();
    for (let i = 0; i < LIMITS.queuedPerPair; i++) await alice.send('bob', new Uint8Array(1));
    expect((await alice.send('bob', new Uint8Array(1))).error).toBe('queue_full');
  });
});

describe('user lookup', () => {
  it('finds exact names only, without using up a prekey', async () => {
    const alice = await Client.start(address, 'alice');
    await Client.start(address, 'bob');
    const lookup = async (name: string, cookie = alice.cookie) =>
      (await fetch(`http://${address}/api/users/${name}`, { headers: { Cookie: cookie } })).status;
    expect(await lookup('bob')).toBe(200);
    expect(await lookup('bo')).toBe(400);
    expect(await lookup('bobb')).toBe(404);
    expect(await lookup('bob', '')).toBe(401);
    expect((await alice.fetchBundle('bob')).oneTimePrekey).not.toBeNull();
  });
});

describe('web page', () => {
  it('is served with a strict security policy', async () => {
    const policy = (await fetch(`http://${address}/health`)).headers.get('content-security-policy');
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self';");
    // One exception, for the program that keeps the page. HTML from text stays blocked.
    expect(policy).toMatch(/require-trusted-types-for 'script'; trusted-types aegis-worker$/);
    expect(policy).toContain("worker-src 'self'");
    expect(policy).not.toMatch(/unsafe|nonce|\*|https?:/);
  });

  it('sends scripts compressed to those who can read that, and lets them keep it', async () => {
    const webRoot = mkdtempSync(join(tmpdir(), 'e2ee-chat-page-'));
    const script = 'console.log("the page");'.repeat(50);
    mkdirSync(join(webRoot, 'assets'));
    writeFileSync(join(webRoot, 'index.html'), '<!doctype html>');
    writeFileSync(join(webRoot, 'assets', 'a.js'), script);
    writeFileSync(join(webRoot, 'assets', 'a.js.br'), brotliCompressSync(script));
    writeFileSync(join(webRoot, 'assets', 'b.js'), script);
    const page = createChatServer({ db, webRoot, log: () => undefined });
    try {
      page.http.listen(0, '127.0.0.1');
      await once(page.http, 'listening');
      const url = `http://127.0.0.1:${String((page.http.address() as AddressInfo).port)}`;
      for (const [name, accepts, encoding] of [
        ['a.js', 'gzip, br', 'br'],
        ['a.js', 'gzip', null],
        ['b.js', 'br', null],
        ['a.js?v=1', 'br', 'br'],
      ] as const) {
        const answer = await fetch(`${url}/assets/${name}`, {
          headers: { 'Accept-Encoding': accepts },
        });
        expect(answer.headers.get('content-encoding')).toBe(encoding);
        expect(answer.headers.get('content-type')).toMatch(/^text\/javascript/);
        expect(answer.headers.get('cache-control')).toContain('immutable');
        expect(await answer.text()).toBe(script);
      }
      // The page itself has to be asked for each time, or nobody would get a new version.
      const { headers } = await fetch(url);
      expect(headers.get('cache-control')).toBe('public, max-age=0');
      expect((await fetch(`${url}/assets/..%2f..%2fchat.db`)).status).not.toBe(200);
      // A browser that remembered it would miss the file when it is there again.
      const missing = await fetch(`${url}/assets/gone.js`);
      expect(missing.status).toBe(404);
      expect(missing.headers.get('cache-control')).toBe('no-store');
    } finally {
      page.close();
      rmSync(webRoot, { recursive: true });
    }
  });

  it('delivers the program that keeps the page, or the one that removes it', async () => {
    const webRoot = mkdtempSync(join(tmpdir(), 'e2ee-chat-page-'));
    writeFileSync(join(webRoot, 'sw.js'), 'keep');
    writeFileSync(join(webRoot, 'sw-off.js'), 'remove');
    try {
      for (const [offlinePages, text] of [
        [true, 'keep'],
        [false, 'remove'],
      ] as const) {
        const page = createChatServer({
          db,
          webRoot,
          config: { offlinePages },
          log: () => undefined,
        });
        page.http.listen(0, '127.0.0.1');
        await once(page.http, 'listening');
        const { port } = page.http.address() as AddressInfo;
        const answer = await fetch(`http://127.0.0.1:${String(port)}/sw.js`);
        page.close();
        expect(await answer.text()).toBe(text);
        expect(answer.headers.get('content-type')).toMatch(/^text\/javascript/);
        expect(answer.headers.get('cache-control')).toBe('no-cache');
      }
    } finally {
      rmSync(webRoot, { recursive: true });
    }
  });

  it('tells browsers to use only HTTPS from then on', async () => {
    const { headers } = await fetch(`http://${address}/health`);
    expect(headers.get('strict-transport-security')).toMatch(/^max-age=\d{8}/);
  });
});

describe('rate limits', () => {
  it('never apply to acknowledging real messages', async () => {
    const alice = await Client.start(address, 'alice');
    const bob = await Client.start(address, 'bob');
    await alice.connect();
    for (let i = 0; i < 5; i++) await alice.send('bob', randomPayload());
    await bob.connect();
    for (let i = 0; i < DEFAULT_CONFIG.rateLimits.socketMessage.max; i++) {
      bob.sendRaw({ type: 'ping' });
    }
    const replies = [];
    for (let i = 0; i < DEFAULT_CONFIG.rateLimits.socketMessage.max + 5; i++) {
      replies.push(await bob.next());
    }
    for (const message of replies.filter(({ type }) => type === 'message')) bob.ack(message);
    bob.sendRaw({ type: 'ping' });
    expect((await bob.next()).error).toBe('rate_limited');
    expect(count('messages')).toBe(0);
  });

  const one = { max: 1, windowMs: 60_000 };

  it('limit HTTP requests', async () => {
    await startServer({
      rateLimits: { ...DEFAULT_CONFIG.rateLimits, register: one, bundle: one, prekeyUpload: one },
    });
    const alice = await Client.start(address, 'alice');
    const attempts: [string, unknown?][] = [
      ['/api/users/alice/bundle'],
      ['/api/prekeys', { oneTimePrekeys: [] }],
    ];
    for (const [path, body] of attempts) {
      expect((await alice.post(path, body)).ok, path).toBe(true);
      expect((await alice.post(path, body)).status, path).toBe(429);
    }
    expect((await alice.post('/api/register', {})).status).toBe(429);
  });

  it('limit login attempts', async () => {
    await startServer({
      rateLimits: { ...DEFAULT_CONFIG.rateLimits, login: { max: 2, windowMs: 60_000 } },
    });
    const alice = await Client.start(address, 'alice');
    expect((await alice.post('/api/login', {})).status).toBe(429);
  });

  it('do not let a client that never reads fill the memory with replies', async () => {
    const alice = await Client.start(address, 'alice');
    await alice.connect();
    alice.socket?.pause();
    // Each frame gets a reply with this reference in it, even once the limit is reached.
    const frame = { type: 'send', ref: 'x'.repeat(64), to: 'nobody', payload: 'AAAA' };
    const isClosed = () => logs.some((line) => line.includes('connection_closed'));
    for (let i = 0; i < 150_000 && !isClosed(); i++) {
      alice.sendRaw(frame);
      if (i % 1000 === 0) await new Promise((resolve) => setImmediate(resolve));
    }
    await vi.waitFor(() => {
      expect(isClosed()).toBe(true);
    }, 5000);
  }, 20_000);

  it('limit connections and socket messages', async () => {
    await startServer({
      rateLimits: { ...DEFAULT_CONFIG.rateLimits, connect: one, socketMessage: one },
    });
    const alice = await Client.start(address, 'alice');
    await alice.connect();
    expect((await alice.send('alice', randomPayload())).type).toBe('queued');
    await alice.next();
    alice.sendRaw({ type: 'send', ref: '2', to: 'alice', payload: 'AAAA' });
    expect(await alice.next()).toEqual({ type: 'error', ref: '2', error: 'rate_limited' });
    await expect(alice.connect()).rejects.toThrow('429');
  });
});

it('never logs message bodies, usernames or session tokens', async () => {
  const alice = await Client.start(address, 'alice');
  await Client.start(address, 'bob');
  await alice.connect();
  const secret = 'SECRETSECRET'; // Also valid base64, so it is accepted as a payload.
  alice.sendRaw({ type: 'send', ref: '1', to: 'bob', payload: secret });
  expect((await alice.next()).type).toBe('queued');
  alice.sendRaw(`{"type":"send","payload":"${secret}"`);
  await alice.next();
  await fetch(`http://${address}/api/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: `{"username":"${secret}`,
  });

  const output = logs.join('\n');
  expect(output).toContain('message_queued');
  for (const hidden of [secret, 'alice', 'bob', alice.cookie.split('=')[1] ?? '']) {
    expect(output).not.toContain(hidden);
  }
});
