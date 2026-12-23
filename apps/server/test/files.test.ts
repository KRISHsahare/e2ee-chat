/** Storing encrypted files: who may read them, the limits, and what happens when it goes wrong. */
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Config, DEFAULT_CONFIG, LIMITS } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { type ChatServer, createChatServer } from '../src/server.ts';
import { Client, ORIGIN } from './client.ts';

let folder: string;
let files: string;
let server: ChatServer;
let db: DatabaseSync;
let address: string;
let logs: string[];

async function start(config: Partial<Config> = {}): Promise<void> {
  db = openDatabase(join(folder, 'chat.db'));
  logs = [];
  server = createChatServer({
    db,
    config,
    filesPath: files,
    log: (event, fields) => logs.push(JSON.stringify({ event, ...fields })),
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
  folder = mkdtempSync(join(tmpdir(), 'e2ee-chat-files-'));
  files = join(folder, 'files');
  await start();
});
afterEach(() => {
  vi.useRealTimers();
  stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

interface TestFile {
  id: string;
  token: string;
  content: Uint8Array<ArrayBuffer>;
}

function newFile(size = 1000): TestFile {
  const token = randomBytes(32);
  return {
    id: createHash('sha256').update(token).digest('hex'),
    token: token.toString('base64'),
    content: new Uint8Array(randomBytes(size)),
  };
}

const send = (client: Client, path: string, init: RequestInit) =>
  fetch(`http://${address}${path}`, {
    ...init,
    headers: { Origin: ORIGIN, Cookie: client.cookie, ...(init.headers as object) },
  });
const upload = (client: Client, { id, content }: TestFile) =>
  send(client, `/api/files/${id}`, { method: 'PUT', body: content });
const download = (client: Client, { id, token }: TestFile) =>
  send(client, `/api/files/${id}`, { headers: { 'X-File-Token': token } });
const errorOf = async (response: Response) => [
  response.status,
  ((await response.json()) as { error: string }).error,
];

describe('files', () => {
  it('can be fetched by whoever knows the token, and only with a login', async () => {
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    const file = newFile();
    const saved = await upload(alice, file);
    expect(saved.status).toBe(200);
    const { expiresAt } = (await saved.json()) as { expiresAt: number };
    expect(expiresAt).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60_000);

    const response = await download(bob, file);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(file.content);
    // A browser never shows it as a page, and nothing on the way keeps a copy.
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(response.headers.get('content-disposition')).toBe('attachment');
    expect(response.headers.get('cache-control')).toBe('no-store');

    const stranger = await Client.create(address, 'stranger');
    expect((await download(stranger, file)).status).toBe(401);
    expect((await upload(stranger, newFile())).status).toBe(401);
  });

  it('do not open with another token, and that looks the same as no file at all', async () => {
    const alice = await Client.start(address, 'alice');
    const file = newFile();
    await upload(alice, file);
    const other = newFile();
    expect(await errorOf(await download(alice, { ...file, token: other.token }))).toEqual([
      404,
      'unknown_file',
    ]);
    expect(await errorOf(await download(alice, other))).toEqual([404, 'unknown_file']);
    const without = await send(alice, `/api/files/${file.id}`, {});
    expect(without.status).toBe(400);
    for (const id of ['x', '..%2f..%2fchat.db', file.id.toUpperCase(), `${file.id}.part`]) {
      expect((await download(alice, { ...file, id })).status, id).toBe(400);
    }
  });

  it('leave no token, name or type in the database or the logs', async () => {
    const alice = await Client.start(address, 'alice');
    const file = newFile();
    await upload(alice, file);
    await download(alice, file);
    const rows = db.prepare('SELECT * FROM files').all();
    expect(Object.keys(rows[0] ?? {})).toEqual(['id', 'owner_id', 'size', 'uploaded_at']);
    const known = JSON.stringify(rows) + logs.join('\n') + server.metrics();
    expect(known).not.toContain(file.token);
    expect(logs.join('\n') + server.metrics()).not.toContain(file.id);
    expect(server.metrics()).toContain('chat_files 1\n');
    expect(server.metrics()).toContain('chat_files_bytes 1000\n');
  });

  it('can be deleted by their owner only', async () => {
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    const file = newFile();
    await upload(alice, file);
    const remove = (client: Client) => client.request('DELETE', `/api/files/${file.id}`);
    expect((await remove(bob)).status).toBe(404);
    expect(existsSync(join(files, file.id))).toBe(true);
    expect((await remove(alice)).status).toBe(204);
    expect(readdirSync(files)).toEqual([]);
    expect((await download(bob, file)).status).toBe(404);
    expect((await remove(alice)).status).toBe(404);
  });

  it('are stored once if the upload is repeated, and nobody else can replace them', async () => {
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    const file = newFile();
    await upload(alice, file);
    expect((await upload(alice, file)).status).toBe(200);
    expect(await errorOf(await upload(bob, { ...file, content: newFile().content }))).toEqual([
      409,
      'id_taken',
    ]);
    expect(new Uint8Array(await (await download(bob, file)).arrayBuffer())).toEqual(file.content);
    expect(readdirSync(files)).toHaveLength(1);
  });

  it('refuse other websites', async () => {
    const alice = await Client.start(address, 'alice');
    const file = newFile();
    const response = await send(alice, `/api/files/${file.id}`, {
      method: 'PUT',
      body: file.content,
      headers: { Origin: 'https://evil.example' },
    });
    expect(response.status).toBe(403);
  });
});

/** An upload that announces more than it sends, so that it stays open. */
function openUpload(client: Client, { id }: TestFile, size: number) {
  const req = request(`http://${address}/api/files/${id}`, {
    method: 'PUT',
    headers: { Origin: ORIGIN, Cookie: client.cookie, 'Content-Length': size },
  });
  req.on('error', () => undefined);
  req.write(Buffer.alloc(100));
  return req;
}

describe('limits', () => {
  it('apply to the size, before anything is stored', async () => {
    const alice = await Client.start(address, 'alice');
    const largest = newFile(LIMITS.fileBytes);
    expect((await upload(alice, largest)).status).toBe(200);
    expect(await errorOf(await upload(alice, newFile(LIMITS.fileBytes + 1)))).toEqual([
      413,
      'too_large',
    ]);
    expect((await upload(alice, newFile(0))).status).toBe(400);
    const req = request(`http://${address}/api/files/${newFile().id}`, {
      method: 'PUT',
      headers: { Origin: ORIGIN, Cookie: alice.cookie, 'Transfer-Encoding': 'chunked' },
    });
    req.end('no length');
    const [response] = (await once(req, 'response')) as [{ statusCode: number }];
    expect(response.statusCode).toBe(411);
    expect(readdirSync(files)).toHaveLength(1);
  });

  it('apply to one user and to everyone, also while uploads are running', async () => {
    stop();
    await start({ maxFilesBytes: 5000 });
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    const running = openUpload(alice, newFile(), 4500);
    await vi.waitFor(() => {
      expect(readdirSync(files)).toHaveLength(1);
    });
    expect(await errorOf(await upload(bob, newFile(1000)))).toEqual([503, 'server_full']);
    running.destroy();
    await vi.waitFor(async () => {
      expect((await upload(bob, newFile(1000))).status).toBe(200);
    });

    db.prepare(`UPDATE files SET size = ? WHERE owner_id = 2`).run(LIMITS.fileBytesPerUser - 10);
    expect(await errorOf(await upload(bob, newFile(1000)))).toEqual([409, 'quota_exceeded']);
  });

  it('allow only a few uploads of one user at once', async () => {
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    const running = Array.from({ length: LIMITS.uploadsAtOnce }, () =>
      openUpload(alice, newFile(), 1000),
    );
    await vi.waitFor(() => {
      expect(readdirSync(files)).toHaveLength(LIMITS.uploadsAtOnce);
    });
    expect(await errorOf(await upload(alice, newFile()))).toEqual([429, 'too_many_uploads']);
    expect((await upload(bob, newFile())).status).toBe(200);
    for (const req of running) req.destroy();
  });

  it('apply to how often someone asks', async () => {
    stop();
    const once_ = { max: 1, windowMs: 60_000 };
    await start({ rateLimits: { ...DEFAULT_CONFIG.rateLimits, upload: once_, download: once_ } });
    const alice = await Client.start(address, 'alice');
    const file = newFile();
    expect([(await upload(alice, file)).status, (await upload(alice, file)).status]).toEqual([
      200, 429,
    ]);
    expect([(await download(alice, file)).status, (await download(alice, file)).status]).toEqual([
      200, 429,
    ]);
  });
});

describe('nothing stays', () => {
  it('of an upload that was interrupted', async () => {
    const alice = await Client.start(address, 'alice');
    const file = newFile();
    const req = openUpload(alice, file, 1000);
    await vi.waitFor(() => {
      expect(readdirSync(files)).toEqual([`${file.id}.part`]);
    });
    req.destroy();
    await vi.waitFor(() => {
      expect(readdirSync(files)).toEqual([]);
    });
    expect((await download(alice, file)).status).toBe(404);
    expect((await upload(alice, file)).status).toBe(200);
  });

  it('when the time is over, and not even before it is deleted', async () => {
    const alice = await Client.start(address, 'alice');
    const [old, fresh] = [newFile(), newFile()];
    await upload(alice, old);
    await upload(alice, fresh);
    db.prepare('UPDATE files SET uploaded_at = 0 WHERE id = ?').run(old.id);
    expect((await download(alice, old)).status).toBe(404);
    stop();
    await start();
    await vi.waitFor(() => {
      expect(readdirSync(files)).toEqual([fresh.id]);
    });
    expect(logs).toContain('{"event":"files_expired","count":1}');
  });

  it('of a deleted account', async () => {
    const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
    const [hers, his] = [newFile(), newFile()];
    await upload(alice, hers);
    await upload(bob, his);
    const confirmation = await alice.signChallenge(
      await alice.requestChallenge(),
      'accountDeletion',
    );
    const { challenge, signature } = confirmation;
    const deleted = await alice.request('DELETE', '/api/account', { challenge, signature });
    expect(deleted.status).toBe(204);
    expect(readdirSync(files)).toEqual([his.id]);
  });

  it('of a crash, but files that are not ours are left alone', async () => {
    stop();
    for (const name of [`${newFile().id}.part`, newFile().id, 'notes.txt']) {
      writeFileSync(join(files, name), 'x');
    }
    await start();
    expect(readdirSync(files)).toEqual(['notes.txt']);
  });
});

it('without a folder, the server accepts no files', async () => {
  stop();
  db = openDatabase(join(folder, 'chat.db'));
  server = createChatServer({ db, log: () => undefined });
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  address = `127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;
  const alice = await Client.start(address, 'alice');
  expect((await upload(alice, newFile())).status).toBe(404);
});

it('being online is passed on like typing: with the real sender, and not when blocked', async () => {
  const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
  await Promise.all([alice.connect(), bob.connect()]);
  alice.sendRaw({ type: 'online', to: 'bob', isAsking: true });
  expect(await bob.next()).toEqual({ type: 'online', from: 'alice', isAsking: true });
  await bob.request('PUT', '/api/blocks/alice');
  alice.sendRaw({ type: 'online', to: 'bob', isAsking: true });
  await alice.settle();
  expect(await bob.settle()).toBe(0);
});
