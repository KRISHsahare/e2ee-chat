/** Limits, deleting old data, stopping, and what the operator can see. */
import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, statfsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addressKey } from '../src/address-key.ts';
import { type Config, DEFAULT_CONFIG, LIMITS } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { readEnvironment } from '../src/environment.ts';
import { errorFields } from '../src/log.ts';
import { RateLimiter } from '../src/rate-limiter.ts';
import { type ChatServer, createChatServer } from '../src/server.ts';
import { Store } from '../src/store.ts';
import { Client, createPrekeys, toBase64 } from './client.ts';

vi.mock('node:fs', async (load) => {
  const real = await load<typeof import('node:fs')>();
  return { ...real, statfsSync: vi.fn(real.statfsSync) };
});

const DAY_MS = 24 * 60 * 60_000;
const cleanups: (() => void)[] = [];
let server: ChatServer;
let db: DatabaseSync;
let address: string;
let logs: string[];

async function start(config: Partial<Config> = {}, path = ':memory:'): Promise<void> {
  db = openDatabase(path);
  logs = [];
  const started = createChatServer({
    db,
    config,
    log: (event, fields) => logs.push(JSON.stringify({ event, ...fields })),
  });
  server = started;
  const opened = db;
  cleanups.unshift(() => {
    started.close();
    if (opened.isOpen) opened.close();
  });
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  address = `127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;
}

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), 'e2ee-chat-'));
  cleanups.push(() => {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  return folder;
}

afterEach(() => {
  vi.useRealTimers();
  for (const cleanUp of cleanups.splice(0)) cleanUp();
});

const count = (table: string) =>
  (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
const payload = (bytes = 100) => crypto.getRandomValues(new Uint8Array(bytes));
const userId = (name: string) =>
  (db.prepare('SELECT id FROM users WHERE username = ?').get(name) as { id: number }).id;
const withLimit = (name: keyof Config['rateLimits'], max: number) => ({
  rateLimits: { ...DEFAULT_CONFIG.rateLimits, [name]: { max, windowMs: 60_000 } },
});

describe('limits per address', () => {
  const tryLogin = async (forwardedFor: string) =>
    (
      await fetch(`http://${address}/api/login/challenge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': forwardedFor },
        body: JSON.stringify({ username: 'nobody' }),
      })
    ).status;

  it('are separate for two users behind a trusted proxy', async () => {
    await start({ ...withLimit('login', 2), trustedProxies: ['127.0.0.1'] });
    expect([await tryLogin('203.0.113.1'), await tryLogin('203.0.113.1')]).toEqual([404, 404]);
    expect(await tryLogin('203.0.113.1')).toBe(429);
    expect(await tryLogin('203.0.113.2')).toBe(404);
    // Only the last entry was written by the proxy. The rest is what the client claims.
    expect(await tryLogin('198.51.100.7, 203.0.113.1')).toBe(429);
  });

  it('cannot be escaped by claiming to be a proxy', async () => {
    await start(withLimit('login', 2));
    await tryLogin('203.0.113.1');
    await tryLogin('203.0.113.2');
    expect(await tryLogin('203.0.113.3')).toBe(429);
  });

  it('count a whole IPv6 network as one, and IPv4 the same in both forms', () => {
    expect(addressKey('2001:db8:1:2::1')).toBe(addressKey('2001:0db8:0001:0002:ffff:1:2:3'));
    expect(addressKey('2001:db8:1:2::1')).not.toBe(addressKey('2001:db8:1:3::1'));
    expect(addressKey('::ffff:203.0.113.1')).toBe('203.0.113.1');
    expect(addressKey('::1')).toBe('0:0:0:0');
    expect(addressKey('fe80::1%eth0')).toBe('fe80:0:0:0');
  });

  it('forget addresses when their time is over', () => {
    const limiter = new RateLimiter({ max: 1, windowMs: 1000 });
    for (let index = 0; index < 100; index += 1) limiter.allow(String(index), index);
    expect(limiter.size).toBe(100);
    expect(limiter.isUsedUp('99', 1050)).toBe(true);
    expect(limiter.allow('99', 1050)).toBe(false);
    expect(limiter.size).toBe(49);
    expect(limiter.allow('99', 1099)).toBe(true);
  });
});

it('nobody can find out names by trying many of them, over HTTP or WebSocket', async () => {
  await start(withLimit('unknownName', 3));
  const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
  await alice.connect();
  const lookup = async (name: string) => (await alice.request('GET', `/api/users/${name}`)).status;
  // The same name again tells nothing new, so it does not count.
  expect([await lookup('guess_1'), await lookup('guess_1')]).toEqual([404, 404]);
  expect((await alice.send('guess_2', payload())).error).toBe('unknown_user');
  expect((await alice.post('/api/users/guess_3/bundle')).status).toBe(404);
  // Now names that exist and names that do not look the same.
  expect([await lookup('guess_4'), await lookup('bob')]).toEqual([429, 429]);
  expect((await alice.send('bob', payload())).error).toBe('rate_limited');
  expect((await bob.request('GET', '/api/users/alice')).status).toBe(200);
});

it('strangers cannot find out names by asking for many logins', async () => {
  await start(withLimit('unknownName', 3));
  await Client.start(address, 'alice');
  const ask = async (username: string) => {
    const body = JSON.stringify({ username });
    const headers = { 'Content-Type': 'application/json' };
    return (await fetch(`http://${address}/api/login/challenge`, { method: 'POST', headers, body }))
      .status;
  };
  // An app whose account is gone may ask for the same name again.
  expect(await Promise.all(['one', 'one', 'one', 'two'].map(ask))).toEqual([404, 404, 404, 404]);
  expect(await ask('alice')).toBe(200);
  expect(await ask('three')).toBe(404);
  expect(await Promise.all(['four', 'alice'].map(ask))).toEqual([429, 429]);
});

it('errors are logged with their kind and place, but never with their message', () => {
  const fields = errorFields(new TypeError('secret text of a user'));
  expect(fields).toEqual({
    error: 'TypeError',
    at: expect.stringMatching(/^hardening\.test\.ts:\d+$/) as string,
  });
  const inside = new Error('first line\n    at secret.js:1:1');
  expect(errorFields(inside)['at']).toMatch(/^hardening/);
  expect(errorFields('secret')).toEqual({ error: '?' });
});

describe('storage', () => {
  it('is limited for each sender, over all recipients', async () => {
    await start();
    for (const name of ['alice', 'bob', 'carol']) await Client.start(address, name);
    const store = new Store(db, DEFAULT_CONFIG);
    const [alice, bob, carol] = [userId('alice'), userId('bob'), userId('carol')];
    const fill = db.prepare(
      `INSERT INTO messages (id, sender_id, recipient_id, device_id, payload, queued_at)
         VALUES (?1, ?2, ?3, ?3, ?4, ?5)`,
    );
    const room = Math.floor(LIMITS.queuedBytesPerSender / LIMITS.payloadBytes);
    db.exec('BEGIN');
    for (let index = 0; index < room; index += 1) {
      const to = index % 2 === 0 ? bob : carol;
      fill.run(`m${String(index)}`, alice, to, payload(LIMITS.payloadBytes), Date.now());
    }
    db.exec('COMMIT');
    expect(store.queueMessage(alice, bob, payload(1))).toBeUndefined();
    expect(store.queueMessage(carol, bob, payload(1))).toBeDefined();
    store.deleteMessage(bob, 'm0');
    expect(store.queueMessage(alice, bob, payload(1))).toBeDefined();
  });

  it('is limited for everyone together, and reading still works then', async () => {
    await start();
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    await alice.connect();
    await alice.send('bob', payload());
    await alice.disconnect();
    const now = new Store(db, DEFAULT_CONFIG).usedBytes();
    server.close();
    const full = createChatServer({ db, config: { maxDatabaseBytes: now }, log: () => undefined });
    cleanups.unshift(() => {
      full.close();
    });
    full.http.listen(0, '127.0.0.1');
    await once(full.http, 'listening');
    const next = `127.0.0.1:${String((full.http.address() as AddressInfo).port)}`;
    const carol = await Client.create(next, 'carol');
    const refused = await carol.post('/api/register', await carol.registration());
    expect([refused.status, await refused.json()]).toEqual([503, { error: 'server_full' }]);

    Object.assign(alice, { address: next });
    Object.assign(bob, { address: next });
    await alice.connect();
    expect((await alice.send('bob', payload())).error).toBe('queue_full');
    await bob.connect();
    expect((await bob.next()).type).toBe('message');
  });

  it('does not grow with every one-time prekey that was ever used', async () => {
    await start({
      rateLimits: {
        ...DEFAULT_CONFIG.rateLimits,
        prekeyUpload: { max: 100, windowMs: 60_000 },
      },
    });
    const alice = await Client.start(address, 'alice', 0);
    const [key] = await createPrekeys(1, 1);
    const id = userId('alice');
    const insert = db.prepare(
      'INSERT INTO one_time_prekeys (device_id, key_id, public_key, issued) VALUES (?, ?, ?, 1)',
    );
    db.exec('BEGIN');
    for (let keyId = 2; keyId <= 3000; keyId += 1) insert.run(id, keyId, payload(65));
    db.exec('COMMIT');
    const upload = async (keyId: number) => {
      const oneTimePrekeys = [{ ...key, keyId }];
      return (await alice.post('/api/prekeys', { oneTimePrekeys })).status;
    };
    expect(await upload(3001)).toBe(201);
    expect(count('one_time_prekeys')).toBe(LIMITS.rememberedPrekeys);
    // The row is gone, but the ID still never comes back.
    expect(await upload(5)).toBe(409);
  });
});

describe('old data', () => {
  it('is deleted in small steps, and messages say when that will be', async () => {
    await start({ messageLifetimeMs: DAY_MS });
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    await alice.connect();
    const queued = await alice.send('bob', payload());
    expect(queued.expiresAt).toBeGreaterThan(Date.now() + DAY_MS - 5000);
    expect(queued.expiresAt).toBeLessThanOrEqual(Date.now() + DAY_MS);

    const old = db.prepare(
      `INSERT INTO messages (id, sender_id, recipient_id, device_id, payload, queued_at)
         VALUES (?1, ?2, ?3, ?3, ?4, ?5)`,
    );
    const [from, to] = [userId('alice'), userId('bob')];
    for (let index = 0; index < 600; index += 1) {
      old.run(`old${String(index)}`, from, to, payload(), Date.now() - DAY_MS - 1);
    }
    // Not even before it is deleted.
    await bob.connect();
    expect((await bob.next()).id).toBe(queued.id);
    expect(await bob.settle()).toBe(0);

    const store = new Store(db, { ...DEFAULT_CONFIG, messageLifetimeMs: DAY_MS });
    expect(store.deleteExpired(DAY_MS)).toEqual({ messages: 500, hasMore: true });
    expect(store.deleteExpired(DAY_MS)).toEqual({ messages: 100, hasMore: false });
    expect(count('messages')).toBe(1);
  });

  it('is deleted when the server starts', async () => {
    const path = join(temporaryFolder(), 'chat.db');
    await start({}, path);
    await Client.start(address, 'alice');
    db.prepare(
      'INSERT INTO messages (id, sender_id, recipient_id, device_id, payload, queued_at) VALUES (?, 1, 1, 1, ?, 0)',
    ).run('old', payload());
    db.exec('UPDATE sessions SET last_used_at = 0');
    server.close();
    db.close();
    await start({}, path);
    expect([count('messages'), count('sessions'), count('users')]).toEqual([0, 0, 1]);
    expect(logs).toContain('{"event":"messages_expired","count":1}');
  });

  it('that a connection already has frees its place when it is confirmed', async () => {
    await start();
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    await alice.connect();
    for (let index = 0; index <= LIMITS.unacknowledged; index += 1) {
      await alice.send('bob', payload());
    }
    await bob.connect();
    const received = [];
    for (let index = 0; index < LIMITS.unacknowledged; index += 1) received.push(await bob.next());
    expect(await bob.settle()).toBe(0);
    const [first] = received;
    if (!first) throw new Error('Nothing arrived');
    db.prepare('DELETE FROM messages WHERE id = ?').run(first.id ?? '');
    bob.ack(first);
    expect((await bob.next()).type).toBe('message');
  });
});

it('another process that uses the database neither stops nor crashes the server', async () => {
  const path = join(temporaryFolder(), 'chat.db');
  await start({}, path);
  const alice = await Client.start(address, 'alice');
  await alice.connect();
  const other = new DatabaseSync(path);
  other.exec('BEGIN EXCLUSIVE');
  const before = Date.now();
  const response = await alice.request('GET', '/api/users/alice');
  expect([response.status, await response.json()]).toEqual([503, { error: 'busy' }]);
  expect(Date.now() - before).toBeLessThan(1500);
  expect((await fetch(`http://${address}/health`)).status).toBe(503);

  const { socket } = alice;
  if (!socket) throw new Error('Not connected');
  const closed = once(socket, 'close');
  alice.sendRaw({ type: 'send', ref: '1', to: 'alice', payload: toBase64(payload()) });
  expect((await closed)[0]).toBe(1013);
  other.exec('COMMIT');
  other.close();
  expect((await alice.request('GET', '/api/users/alice')).status).toBe(200);
});

describe('a full disk', () => {
  it('is noticed by the health check', async () => {
    const path = join(temporaryFolder(), 'chat.db');
    await start({}, path);
    const health = async () => (await fetch(`http://${address}/health`)).status;
    expect(await health()).toBe(200);
    vi.mocked(statfsSync).mockReturnValue(Object.assign(statfsSync('.'), { bavail: 1 }));
    expect(await health()).toBe(503);
    vi.mocked(statfsSync).mockReset();
    expect(await health()).toBe(200);
  });

  it('is reported for the message that it concerns', async () => {
    await start();
    const [alice] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    await alice.connect();
    const { page_count: pages } = db.prepare('PRAGMA page_count').get() as { page_count: number };
    db.exec(`PRAGMA max_page_count = ${String(pages)}`);
    alice.sendRaw({ type: 'send', ref: 'r1', to: 'bob', payload: toBase64(randomBytes(30_000)) });
    expect(await alice.next()).toEqual({ type: 'error', ref: 'r1', error: 'internal_error' });
  });
});

describe('stopping', () => {
  it('tells connected apps, and accepts nobody new', async () => {
    await start();
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    await alice.connect();
    const { socket } = alice;
    if (!socket) throw new Error('Not connected');
    const closed = once(socket, 'close');
    const before = Date.now();
    const stopped = server.shutdown();
    await expect(bob.connect()).rejects.toThrow();
    expect((await closed)[0]).toBe(1001);
    await stopped;
    expect(Date.now() - before).toBeLessThan(2000);
    await expect(fetch(`http://${address}/health`)).rejects.toThrow();
  });

  // Windows has no signals: there a program is always ended at once.
  it.skipIf(process.platform === 'win32')('works with the signal that Docker sends', async () => {
    const entry = new URL('../src/index.ts', import.meta.url);
    const child: ChildProcess = spawn(process.execPath, [entry.pathname], {
      env: {
        ...process.env,
        SERVER_PORT: '29127',
        DATABASE_PATH: join(temporaryFolder(), 'chat.db'),
      },
    });
    if (!child.stdout) throw new Error('No output');
    await once(child.stdout, 'data');
    child.kill('SIGTERM');
    expect(await once(child, 'exit')).toEqual([0, null]);
  });
});

it('a locked database gives no metrics, but does not end the server', async () => {
  // Below 32768, because Linux gives higher ports to any program. A taken one ends this server.
  const path = join(temporaryFolder(), 'chat.db');
  const child: ChildProcess = spawn(
    process.execPath,
    [fileURLToPath(new URL('../src/index.ts', import.meta.url))],
    { env: { ...process.env, SERVER_PORT: '29128', METRICS_PORT: '29129', DATABASE_PATH: path } },
  );
  if (!child.stdout) throw new Error('No output');
  await once(child.stdout, 'data');
  const lock = new DatabaseSync(path);
  try {
    const status = async () => (await fetch('http://127.0.0.1:29129/metrics')).status;
    lock.exec('BEGIN EXCLUSIVE');
    expect(await status()).toBe(503);
    lock.exec('ROLLBACK');
    expect(await status()).toBe(200);
  } finally {
    lock.close();
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
  }
});

it('metrics and logs contain numbers, but no names, keys or tokens', async () => {
  await start(withLimit('unknownName', 1));
  const names = ['secret_alice', 'secret_bob', 'secret_ghost', 'secret_other'];
  const [alice, bob] = [
    await Client.start(address, 'secret_alice'),
    await Client.start(address, 'secret_bob'),
  ];
  await alice.connect();
  const body = payload();
  await alice.send('secret_bob', body);
  await alice.send('secret_ghost', body);
  await alice.send('secret_other', body);
  alice.sendRaw({ type: 'typing', to: 'secret_bob' });
  alice.sendRaw('{"from":"secret_alice"}');
  await alice.next();
  await fetch(`http://${address}/api/users/secret_ghost?token=${alice.cookie}`);
  await bob.request('DELETE', '/api/sessions');

  const text = server.metrics();
  expect(text).toContain('chat_users 2\n');
  expect(text).toContain('chat_users_online 1\n');
  expect(text).toContain('chat_events_total{event="user_registered"} 2\n');
  expect(text).toMatch(/chat_http_responses_total\{status="2xx"\} \d+/);
  expect(text).toMatch(/chat_database_bytes [1-9]/);
  expect(text).toMatch(/chat_message_seconds_bucket\{le="\+Inf"\} 1\n/);
  expect(text).toMatch(/chat_http_request_seconds_count [1-9]/);
  for (const line of text.trim().split('\n')) {
    expect(line).toMatch(
      /^(# TYPE chat_\w+ (gauge|counter|histogram)|chat_\w+(\{\w+="[\w.+]+"\})? [\d.e-]+)$/,
    );
  }
  const everything = text + logs.join('\n');
  const { identityKey } = await bob.fetchBundle('secret_alice');
  for (const hidden of [
    ...names,
    identityKey,
    toBase64(body),
    alice.cookie.split('=')[1] ?? '',
    '127.0.0.1',
  ]) {
    expect(everything).not.toContain(hidden);
  }
});

describe('settings from outside', () => {
  it('have safe values if nothing is given', () => {
    expect(readEnvironment({})).toMatchObject({
      port: 3001,
      host: '127.0.0.1',
      metricsPort: undefined,
      metricsHost: '127.0.0.1',
      config: { trustedProxies: [], messageLifetimeMs: 30 * DAY_MS },
    });
  });

  it('are read, and refused if they make no sense', () => {
    const { config, metricsPort, metricsHost } = readEnvironment({
      ALLOWED_ORIGINS: 'https://a.example, https://b.example',
      TRUSTED_PROXIES: '10.0.0.2',
      MESSAGE_DAYS: '7',
      METRICS_PORT: '9100',
      METRICS_HOST: '0.0.0.0',
    });
    expect(config).toMatchObject({
      allowedOrigins: ['https://a.example', 'https://b.example'],
      trustedProxies: ['10.0.0.2'],
      messageLifetimeMs: 7 * DAY_MS,
    });
    expect(metricsPort).toBe(9100);
    expect(metricsHost).toBe('0.0.0.0');
    for (const env of [
      { MESSAGE_DAYS: '0' },
      { MESSAGE_DAYS: '31' },
      { MESSAGE_DAYS: '7 days' },
      { MAX_DATABASE_MB: '-1' },
      { SERVER_PORT: '70000' },
    ]) {
      expect(() => readEnvironment(env)).toThrow(/must be a whole number/);
    }
  });
});
