/** Delivery under difficult conditions: many at once, broken connections, and a restored server. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createBackup, restoreBackup } from '../../server/src/backup.ts';
import { openDatabase } from '../../server/src/database.ts';
import { isImportant } from '../src/client/schema.ts';
import {
  type TestUser,
  befriend,
  connect,
  db,
  eventually,
  filesPath,
  messageWith,
  online,
  open,
  replaceServer,
  settled,
  startNetwork,
  textsOf,
} from './network.ts';

startNetwork();

it('many people write to one at the same time while connections break, and each text arrives once', async () => {
  const names = ['ann', 'ben', 'cleo', 'dan', 'eve', 'finn'];
  const texts = Array.from({ length: 10 }, (_, index) => `number ${String(index)}`);
  const hub = await online('hub');
  const senders = await Promise.all(names.map(online));
  for (const sender of senders) await befriend(sender, hub);
  await settled(hub, ...senders);

  const breaking = setInterval(() => {
    for (const { sockets } of [hub, ...senders.slice(0, 3)]) sockets.at(-1)?.terminate();
  }, 150);
  try {
    await Promise.all(
      senders.flatMap(({ client }) => texts.map((text) => client.send('hub', text))),
    );
    // And back, so that both directions are busy.
    await Promise.all(names.map((name) => hub.client.send(name, `to ${name}`)));
    await new Promise((resolve) => setTimeout(resolve, 600));
  } finally {
    clearInterval(breaking);
  }
  for (const sender of senders) {
    await eventually(async () => {
      const received = (await textsOf(hub, sender.name)).filter((text) => texts.includes(text));
      expect(received).toEqual(texts);
      expect(await textsOf(sender, 'hub')).toContain(`to ${sender.name}`);
    });
  }
  await settled(hub, ...senders);
  for (const { errors } of [hub, ...senders]) {
    expect(errors.filter(({ name }) => /Decrypt|Invalid|Replay/.test(name))).toEqual([]);
  }
}, 30_000);

it('chats go on after the server went back to a backup', async () => {
  const [alice, bob, carol] = [await online('alice'), await online('bob'), await online('carol')];
  await befriend(alice, bob);
  await alice.client.send('bob', 'before');
  await messageWith(bob, 'alice', 'before');
  await settled(alice, bob);
  await bob.client.close();
  await alice.client.send('bob', 'waiting');
  await eventually(() => {
    expect(db.prepare('SELECT count(*) AS n FROM messages').get()).toEqual({ n: 1 });
  });

  const folder = mkdtempSync(join(tmpdir(), 'e2ee-chat-delivery-'));
  // After the server is closed, which is when its files can be deleted.
  onTestFinished(() => {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  const live = join(folder, 'live.db');
  db.prepare('VACUUM INTO ?').run(live);
  createBackup({ databasePath: live, filesPath }, join(folder, 'backup'));

  // All of this happens after the backup, so the restored server does not know about it.
  const back = await connect(await open('bob'));
  await messageWith(back, 'alice', 'waiting');
  await back.client.send('alice', 'answer');
  await messageWith(alice, 'bob', 'answer');
  await carol.client.addContact('bob');
  await eventually(async () => {
    expect((await back.client.person('carol'))?.relation).toBe('incoming');
  });
  await settled(alice, back, carol);

  const restored = { databasePath: join(folder, 'chat.db'), filesPath: join(folder, 'files') };
  restoreBackup(join(folder, 'backup'), restored);
  await replaceServer(openDatabase(restored.databasePath), restored.filesPath);
  const all: TestUser[] = [alice, back, carol];
  await eventually(() => {
    expect(all.map(({ client }) => client.status)).toEqual(['online', 'online', 'online']);
  });

  await alice.client.send('bob', 'after');
  await messageWith(back, 'alice', 'after');
  await back.client.send('alice', 'still here');
  await messageWith(alice, 'bob', 'still here');
  // Somebody new needs prekeys that bob still has, although the backup knew older ones.
  const dora = await online('dora');
  await befriend(dora, back);
  await dora.client.send('bob', 'a new chat');
  await messageWith(back, 'dora', 'a new chat');
  await settled(...all, dora);

  expect(await textsOf(back, 'alice')).toEqual([
    'before',
    'waiting',
    'answer',
    'after',
    'still here',
  ]);
  for (const { name, client } of [...all, dora]) {
    const serious = (await client.securityEvents()).filter(isImportant);
    expect(serious, name).toEqual([]);
  }
}, 30_000);

it('a server without room is named as the reason, and the message goes out by itself later', async () => {
  const [ann, ben] = [await online('ann'), await online('ben')];
  await befriend(ann, ben);
  await settled(ann, ben);
  await ben.client.close();
  const { n } = db.prepare('SELECT page_count AS n FROM pragma_page_count()').get() as {
    n: number;
  };
  db.exec(`PRAGMA max_page_count = ${String(n)}`);
  const texts = Array.from({ length: 12 }, (_, index) => `${String(index)} ${'x'.repeat(8000)}`);
  for (const text of texts) await ann.client.send('ben', text);
  await eventually(() => {
    expect(ann.client.isRefused('ben')).toBe(true);
  });
  expect(ann.client.status).toBe('online');
  db.exec('PRAGMA max_page_count = 1000000');
  await vi.waitFor(
    () => {
      expect(ann.client.isRefused('ben')).toBe(false);
    },
    { timeout: 15_000 },
  );
  const again = await connect(await open('ben'));
  await eventually(async () => {
    expect(await textsOf(again, 'ann')).toEqual(texts);
  });
}, 30_000);
