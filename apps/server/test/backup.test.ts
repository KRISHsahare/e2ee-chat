/** Copying everything the server has, and going back to such a copy. */
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { type Storage, checkBackup, createBackup, restoreBackup } from '../src/backup.ts';
import { LIMITS } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { type ChatServer, createChatServer } from '../src/server.ts';
import { Client, ORIGIN, fromBase64, toBase64 } from './client.ts';

let folder: string;
let storage: Storage;
let backup: string;
let stop: () => void;
let address: string;

async function start(): Promise<void> {
  const db = openDatabase(storage.databasePath);
  const server: ChatServer = createChatServer({
    db,
    filesPath: storage.filesPath,
    log: () => undefined,
  });
  stop = () => {
    server.close();
    if (db.isOpen) db.close();
  };
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  address = `127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'e2ee-chat-backup-'));
  storage = { databasePath: join(folder, 'chat.db'), filesPath: join(folder, 'files') };
  backup = join(folder, 'backup');
  await start();
});
afterEach(() => {
  stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

/** The same account on a server that was set up again. */
const move = (client: Client) => Object.assign(client, { address });

async function upload(client: Client, content: Buffer) {
  const token = randomBytes(32);
  const id = createHash('sha256').update(token).digest('hex');
  const { status } = await fetch(`http://${address}/api/files/${id}`, {
    method: 'PUT',
    headers: { Origin: ORIGIN, Cookie: client.cookie },
    body: new Uint8Array(content),
  });
  expect(status).toBe(200);
  return { id, token };
}

it('brings back accounts, waiting messages and files, but no login and no used prekey', async () => {
  const [alice, bob] = [
    await Client.start(address, 'alice'),
    await Client.start(address, 'bob', 5),
  ];
  await alice.connect();
  await alice.send('bob', new Uint8Array([1, 2, 3]));
  const content = randomBytes(5000);
  const { id, token } = await upload(alice, content);
  const summary = createBackup(storage, backup);
  expect(summary).toEqual({ users: 2, messages: 1, files: 1 });
  const used = (await alice.fetchBundle('bob')).oneTimePrekey;
  expect(used).not.toBeNull();

  stop();
  rmSync(storage.databasePath);
  rmSync(storage.filesPath, { recursive: true });
  expect(restoreBackup(backup, storage)).toEqual(summary);
  await start();

  expect((await move(alice).post('/api/logout')).status).toBe(401);
  expect((await alice.logIn()).status).toBe(200);
  expect((await alice.fetchBundle('bob')).oneTimePrekey).toBeNull();
  await move(bob).logIn();
  await bob.connect();
  const message = await bob.next();
  expect(fromBase64(message.payload ?? '')).toEqual(new Uint8Array([1, 2, 3]));
  const file = await bob.request('GET', `/api/files/${id}`, undefined, {
    'X-File-Token': toBase64(token),
  });
  expect(Buffer.from(await file.arrayBuffer()).equals(content)).toBe(true);
});

it('is complete and consistent while the server is busy, and nobody is refused', async () => {
  const [alice, bob] = [await Client.start(address, 'alice'), await Client.start(address, 'bob')];
  await alice.connect();
  const command = fileURLToPath(new URL('../src/backup-command.ts', import.meta.url));
  const done = new AbortController();
  let sent = 0;
  const writing = (async () => {
    // Bob is not there, and only so many messages may wait for him. A slow backup must not reach that.
    while (!done.signal.aborted && sent < LIMITS.queuedPerPair / 2) {
      expect(await alice.send('bob', randomBytes(100))).toMatchObject({ type: 'queued' });
      sent += 1;
    }
  })();
  const child = spawn(process.execPath, [command, 'create', backup], {
    env: { ...process.env, DATABASE_PATH: storage.databasePath },
  });
  let output = '';
  child.stdout.on('data', (data: Buffer) => (output += data.toString()));
  const [code] = (await once(child, 'exit')) as [number];
  done.abort();
  await writing;
  expect(code).toBe(0);
  expect(JSON.parse(output)).toMatchObject({ create: 'ok', users: 2, files: 0 });
  expect(checkBackup(backup).messages).toBeLessThanOrEqual(sent);
  expect(bob.username).toBe('bob');
});

it('keeps what was there before under another name', async () => {
  await Client.start(address, 'alice');
  createBackup(storage, backup);
  await Client.start(address, 'later');
  stop();
  writeFileSync(`${storage.databasePath}-journal`, 'unfinished');
  restoreBackup(backup, storage, new Date(0));

  const suffix = '.before-restore-1970-01-01T00-00-00-000Z';
  const names = (path: string) => {
    const db = new DatabaseSync(path, { readOnly: true });
    const rows = db.prepare('SELECT username FROM users').all();
    db.close();
    return rows.map(({ username }) => username);
  };
  expect(names(storage.databasePath)).toEqual(['alice']);
  // With its journal, this would be repaired first. The names are what matters here.
  rmSync(`${storage.databasePath}-journal${suffix}`);
  expect(names(storage.databasePath + suffix)).toEqual(['alice', 'later']);
  expect(existsSync(`${storage.databasePath}-journal`)).toBe(false);
});

it.each(['files', 'chat.db'])('changes nothing if %s cannot be moved away', async (name) => {
  const alice = await Client.start(address, 'alice');
  await upload(alice, randomBytes(100));
  createBackup(storage, backup);
  const { id } = await upload(alice, randomBytes(100));
  stop();
  // A folder with something in it is in the way.
  mkdirSync(join(folder, `${name}.before-restore-1970-01-01T00-00-00-000Z`, 'x'), {
    recursive: true,
  });
  const before = readdirSync(folder).sort();
  expect(() => restoreBackup(backup, storage, new Date(0))).toThrow('Nothing was changed');
  expect(readdirSync(folder).sort()).toEqual(before);

  // Without its database, the server would delete all files at the start.
  await start();
  expect(readdirSync(storage.filesPath)).toContain(id);
  expect((await move(alice).logIn()).status).toBe(200);
});

it('accepts a backup without files whose empty folder got lost', async () => {
  await Client.start(address, 'alice');
  createBackup(storage, backup);
  stop();
  rmSync(join(backup, 'files'), { recursive: true });
  expect(restoreBackup(backup, storage)).toEqual({ users: 1, messages: 0, files: 0 });
  await start();
});

it('refuses a damaged backup, and changes nothing then', async () => {
  const alice = await Client.start(address, 'alice');
  await upload(alice, randomBytes(100));
  createBackup(storage, backup);
  stop();
  const before = readFileSync(storage.databasePath);
  const [name = ''] = readdirSync(join(backup, 'files'));
  truncateSync(join(backup, 'files', name), 50);
  expect(() => restoreBackup(backup, storage)).toThrow('damaged or missing');
  expect(() => restoreBackup(join(folder, 'nothing'), storage)).toThrow('is not a backup');
  expect(() => createBackup(storage, backup)).toThrow('exists already');
  expect(readFileSync(storage.databasePath).equals(before)).toBe(true);
  expect(readdirSync(folder).sort()).toEqual(expect.not.arrayContaining(['backup.part']));
});

it.each(['files', 'chat.db'])(
  'notices one changed byte in %s, before it replaces anything',
  async (part) => {
    const alice = await Client.start(address, 'alice');
    await upload(alice, randomBytes(100));
    createBackup(storage, backup);
    stop();
    const before = readFileSync(storage.databasePath);
    const [name = ''] = readdirSync(join(backup, 'files'));
    const path = part === 'files' ? join(backup, 'files', name) : join(backup, part);
    const content = readFileSync(path);
    const at = part === 'files' ? 50 : content.lastIndexOf('alice');
    content.writeUInt8(content.readUInt8(at) ^ 1, at);
    writeFileSync(path, content);
    expect(() => restoreBackup(backup, storage)).toThrow('damaged or missing');
    expect(readFileSync(storage.databasePath).equals(before)).toBe(true);
  },
);

it('still accepts a backup from before there were checksums', async () => {
  await upload(await Client.start(address, 'alice'), randomBytes(100));
  createBackup(storage, backup);
  rmSync(join(backup, 'checksums.txt'));
  expect(checkBackup(backup)).toEqual({ users: 1, messages: 0, files: 1 });
});

it('a new one takes the place of one that was interrupted, and of nothing else', async () => {
  await Client.start(address, 'alice');
  mkdirSync(join(folder, 'backup.part', 'files'), { recursive: true });
  writeFileSync(join(folder, 'backup.part', 'chat.db'), 'half');
  mkdirSync(join(folder, 'other.part'));
  expect(createBackup(storage, backup).users).toBe(1);
  expect(readdirSync(folder)).not.toContain('backup.part');
  expect(readdirSync(folder)).toContain('other.part');
});

it('has no trace of a login', async () => {
  const alice = await Client.start(address, 'alice');
  createBackup(storage, backup);
  const token = alice.cookie.split('=')[1] ?? '';
  const hash = createHash('sha256').update(token).digest();
  expect(readFileSync(storage.databasePath).includes(hash)).toBe(true);
  expect(readFileSync(join(backup, 'chat.db')).includes(hash)).toBe(false);
});

it('the command explains what is wrong', () => {
  const command = fileURLToPath(new URL('../src/backup-command.ts', import.meta.url));
  const run =
    (...args: string[]) =>
    () =>
      execFileSync(process.execPath, [command, ...args], { stdio: 'pipe' });
  expect(run('create')).toThrow('Usage');
  expect(run('delete', backup)).toThrow('Unknown action');
});
