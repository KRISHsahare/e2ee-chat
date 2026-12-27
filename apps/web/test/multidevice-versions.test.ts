/** Old and new formats next to each other, and lists or messages that somebody else made up. */
import {
  type SignedDeviceList,
  openDeviceList,
  readUnverifiedHeader,
  signDeviceList,
} from '@e2ee-chat/crypto';
import { type IDBPDatabase, openDB } from 'idb';
import { describe, expect, it, vi } from 'vitest';
import {
  type Account,
  type Contact,
  KeyStore,
  type LaterMessage,
  type OutboxEntry,
  type Session,
  UPGRADES,
} from '../src/client/key-store.ts';
import { addDevice, onTwoDevices } from './devices.ts';
import {
  type Network,
  type TestUser,
  befriend,
  connect,
  db,
  eventually,
  messageWith,
  messagesOf,
  online,
  open,
  readStore,
  reopen,
  settled,
  startNetwork,
  textsOf,
} from './network.ts';
import { itPlain } from './passphrase.ts';

startNetwork({ devicesPerUser: 3 });
vi.setConfig({ testTimeout: 20_000 });

/** An app from before linked devices signs no list, so it never sends or gets format 4. */
const oldApp: Network = (send) => (input, init) =>
  typeof input === 'string' && input.endsWith('/api/links') && init?.method === 'GET'
    ? Promise.resolve(Response.json({ isOn: false }))
    : send(input, init);

async function onlineWithOldApp(name: string): Promise<TestUser> {
  const user = await open(name, oldApp);
  await user.client.signUp();
  return connect(user);
}

const versions = () =>
  new Set(
    db
      .prepare('SELECT payload FROM seen')
      .all()
      .map(({ payload }) => readUnverifiedHeader(new Uint8Array(payload as Uint8Array)).version),
  );
const kinds = async ({ client }: TestUser) =>
  (await client.securityEvents()).map(({ kind }) => kind);
const deviceIds = async (user: TestUser) =>
  (await user.client.ownDevices()).devices.map(({ id }) => id);

/** Changes one record in a closed or open database directly. */
async function change<T>(
  { name, storage }: TestUser,
  store: string,
  edit: (value: T) => T,
): Promise<void> {
  const home = globalThis.indexedDB;
  globalThis.indexedDB = storage;
  const opening = openDB(`e2ee-chat:${name}`);
  globalThis.indexedDB = home;
  const raw = await opening;
  let cursor = await raw.transaction(store, 'readwrite').store.openCursor();
  while (cursor) {
    await cursor.update(edit(cursor.value as T));
    cursor = await cursor.continue();
  }
  raw.close();
}

describe('a contact with an old app', () => {
  it('goes on chatting with the first device, and the others see it too', async () => {
    const alice = await onTwoDevices('alice');
    const bob = await onlineWithOldApp('bob');
    await befriend(alice.first, bob);
    db.exec('DELETE FROM seen');
    await alice.first.client.send('bob', 'to the old app');
    await messageWith(bob, 'alice', 'to the old app');
    await bob.client.send('alice', 'from the old app');
    await eventually(async () => {
      for (const user of [alice.first, alice.second]) {
        expect(await textsOf(user, 'bob')).toEqual(['to the old app', 'from the old app']);
      }
    });
    const { seq } = await messageWith(bob, 'alice', 'to the old app');
    await bob.client.react('alice', seq, '👍');
    await eventually(async () => {
      const [message] = await messagesOf(alice.second, 'bob');
      expect(message?.reactions?.['bob']?.emoji).toBe('👍');
    });
    await settled(alice.first, alice.second, bob);
    // Format 4 only between the devices of Alice.
    expect(versions()).toEqual(new Set([3, 4]));
    expect(bob.errors).toEqual([]);
    expect(alice.first.errors).toEqual([]);
    expect(alice.second.errors).toEqual([]);
    // Bob got one receipt for his message, and not one from each device.
    expect((await messagesOf(bob, 'alice')).map(({ status }) => status)).toEqual([
      'received',
      'delivered',
    ]);
  });

  it('is told apart: a linked device says that it cannot write to them', async () => {
    const alice = await onTwoDevices('alice');
    const bob = await onlineWithOldApp('bob');
    await befriend(alice.first, bob);
    await settled(alice.first, alice.second, bob);
    await alice.second.client.send('bob', 'From here?');
    await eventually(async () => {
      expect(await messageWith(alice.second, 'bob', 'From here?')).toMatchObject({
        status: 'failed',
        problem: 'old_app',
      });
    });
    await settled(alice.first, bob);
    expect(await textsOf(bob, 'alice')).toEqual([]);
    expect((await bob.client.contact('alice'))?.hasNewKeys).toBe(false);
  });

  it('can update at any time. The chat, the safety number and the check stay', async () => {
    const alice = await onTwoDevices('alice');
    const bob = await onlineWithOldApp('bob');
    await befriend(alice.first, bob);
    await alice.first.client.send('bob', 'before');
    await messageWith(bob, 'alice', 'before');
    await alice.first.client.markVerified('bob');
    const before = await alice.first.client.contact('bob');
    await settled(alice.first, alice.second, bob);

    // Alice writes in the old format while Bob installs the new app.
    await bob.client.close();
    await alice.first.client.send('bob', 'queued');
    await eventually(() => {
      expect(db.prepare('SELECT count(*) AS n FROM messages').get()).toEqual({ n: 1 });
    });
    const updated = await connect(await open('bob'));
    await messageWith(updated, 'alice', 'queued');
    db.exec('DELETE FROM seen');
    await updated.client.send('alice', 'after');
    await messageWith(alice.second, 'bob', 'after');
    await alice.second.client.send('bob', 'from the linked one');
    await messageWith(updated, 'alice', 'from the linked one');
    await settled(alice.first, alice.second, updated);
    expect(versions()).toEqual(new Set([4]));
    expect(await alice.first.client.contact('bob')).toEqual(before);
    expect(updated.errors).toEqual([]);
    expect(await textsOf(updated, 'alice')).toEqual([
      'before',
      'queued',
      'after',
      'from the linked one',
    ]);
  });

  itPlain('cannot go back to the old format for long', async () => {
    const alice = await online('alice');
    const bob = await onlineWithOldApp('bob');
    await befriend(alice, bob);
    await settled(alice, bob);
    await alice.client.close();
    await bob.client.send('alice', 'an old message');
    await settled(bob).catch(() => undefined);
    // Alice knows a list of Bob for more than 30 days.
    await change<Contact>(alice, 'contacts', (contact) => ({
      ...contact,
      listSince: Date.now() - 31 * 24 * 60 * 60_000,
    }));
    const again = await connect(await open('alice'));
    await eventually(async () => {
      expect(await kinds(again)).toContain('decryption-failed');
    });
    expect(await textsOf(again, 'bob')).not.toContain('an old message');
  });
});

itPlain('a new session in the old format is refused after 30 days, too', async () => {
  const alice = await online('alice');
  const bob = await onlineWithOldApp('bob');
  await befriend(alice, bob);
  await settled(alice, bob);
  await alice.client.close();
  await bob.client.close();
  await change<Contact>(alice, 'contacts', (contact) => ({
    ...contact,
    listSince: Date.now() - 31 * 24 * 60 * 60_000,
  }));
  const raw = await openDB('e2ee-chat:bob');
  await raw.clear('sessions');
  raw.close();
  const old = await open('bob', oldApp);
  await connect(old);
  await old.client.send('alice', 'started anew');
  await eventually(() => {
    expect(db.prepare('SELECT count(*) AS n FROM messages').get()).not.toEqual({ n: 0 });
  });
  const again = await connect(await open('alice'));
  await eventually(async () => {
    expect(await kinds(again)).toContain('decryption-failed');
  });
  expect(await textsOf(again, 'bob')).not.toContain('started anew');
});

describe('a format that this version does not know', () => {
  itPlain('is kept, shown as such, and read after an update', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    await bob.client.close();
    await alice.client.send('bob', 'from the future');
    await eventually(() => {
      expect(db.prepare('SELECT count(*) AS n FROM messages').get()).toEqual({ n: 1 });
    });
    db.exec(`UPDATE messages SET payload = CAST(X'05' || substr(payload, 2) AS BLOB)`);
    const old = await connect(await open('bob'));
    await eventually(async () => {
      expect((await messagesOf(old, 'alice')).at(-1)?.status).toBe('unsupported');
    });
    // The server may forget it now, because this device has it.
    await settled(old);
    expect(await kinds(old)).not.toContain('decryption-failed');
    await alice.client.send('bob', 'meanwhile');
    await messageWith(old, 'alice', 'meanwhile');
    await old.client.close();

    await change<LaterMessage>(old, 'later', (message) => {
      const payload = Buffer.from(message.payload, 'base64');
      payload[0] = 4;
      return { ...message, payload: payload.toString('base64') };
    });
    const updated = await connect(await open('bob'));
    await messageWith(updated, 'alice', 'from the future');
    expect(await readStore('bob', 'later')).toEqual([]);
    const rows = await messagesOf(updated, 'alice');
    expect(rows.filter(({ status }) => status === 'unsupported')).toEqual([]);
    expect(updated.errors).toEqual([]);
  });
});

itPlain(
  'data from before linked devices moves over: sessions, checks and waiting messages',
  async () => {
    // Everybody has the version before, which knows no lists.
    const alice = await onlineWithOldApp('alice');
    const bob = await onlineWithOldApp('bob');
    await befriend(alice, bob);
    await alice.client.send('bob', 'before');
    await messageWith(bob, 'alice', 'before');
    await alice.client.markVerified('bob');
    const contact = await alice.client.contact('bob');
    await settled(alice, bob);
    // One more is encrypted, but the server never got it.
    const socket = alice.sockets.at(-1);
    if (!socket) throw new Error('Not connected');
    socket.send = () => {
      void alice.client.close();
    };
    await alice.client.send('bob', 'waiting');
    await eventually(async () => {
      const [entry] = (await readStore('alice', 'outbox')) as OutboxEntry[];
      expect(entry?.payload).toBeTruthy();
    });
    await alice.client.close();

    await toVersion5('alice');
    const updated = await connect(await open('alice'));
    await messageWith(bob, 'alice', 'waiting');
    await updated.client.send('bob', 'after');
    await messageWith(bob, 'alice', 'after');
    await bob.client.send('alice', 'answer');
    await messageWith(updated, 'bob', 'answer');
    expect(await textsOf(updated, 'bob')).toEqual(['before', 'waiting', 'after', 'answer']);
    expect(await updated.client.contact('bob')).toEqual(contact);
    const sessions = (await readStore('alice', 'sessions')) as Session[];
    // The same session goes on. A new one would mean that the old one was lost.
    expect(sessions.map(({ peer, device }) => [peer, device])).toEqual([['bob', '']]);
    expect([...updated.errors, ...bob.errors]).toEqual([]);
  },
);

/** Rewrites a database as the version before left it. */
async function toVersion5(name: string): Promise<void> {
  const raw = await openDB(`e2ee-chat:${name}`);
  const isNewer = (store: string) => store === 'later' || store === 'drafts';
  const stores = [...raw.objectStoreNames].filter((store) => !isNewer(store));
  const content = new Map<string, { keys: IDBValidKey[]; values: Record<string, unknown>[] }>();
  for (const store of stores) {
    content.set(store, {
      keys: await raw.getAllKeys(store),
      values: (await raw.getAll(store)) as Record<string, unknown>[],
    });
  }
  raw.close();
  await KeyStore.delete(name);
  const old: IDBPDatabase = await openDB(`e2ee-chat:${name}`, 5, {
    upgrade(store, _old, _new, tx) {
      void (async () => {
        for (const step of UPGRADES.slice(0, 5)) await step(store as never, tx as never);
      })();
    },
  });
  for (const [store, { keys, values }] of content) {
    const tx = old.transaction(store, 'readwrite');
    const hasOwnKeys = tx.store.keyPath === null;
    for (const [index, value] of values.entries()) {
      const { device, ...session } = value;
      if (store === 'sessions') expect(device).toBe('');
      await tx.store.put(
        store === 'sessions' ? session : value,
        hasOwnKeys ? keys[index] : undefined,
      );
    }
    await tx.done;
  }
  old.close();
}

describe('what others could try', () => {
  itPlain('a contact cannot say what we wrote', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    const raw = await openDB('e2ee-chat:bob');
    const content = { type: 'text', text: 'I owe Bob money' };
    const own = { do: 'sent', chat: 'bob', id: '0'.repeat(32), sentAt: 1, content };
    await raw.add('outbox', {
      peer: 'alice',
      content: { type: 'own', own },
      payload: null,
      messageSeq: null,
    });
    raw.close();
    const again = await reopen(bob);
    await again.client.send('alice', 'Hello');
    await messageWith(alice, 'bob', 'Hello');
    const rows = await messagesOf(alice, 'bob');
    expect(rows.map(({ text }) => text)).not.toContain('I owe Bob money');
    expect(rows.some(({ status }) => status === 'unsupported')).toBe(true);
  });

  it('what a device sent is refused once the contact knows that it was removed', async () => {
    const alice = await onTwoDevices('alice');
    const bob = await online('bob');
    await befriend(alice.first, bob);
    await settled(alice.first, alice.second, bob);
    await bob.client.close();
    await alice.second.client.send('bob', 'held back');
    await eventually(() => {
      expect(db.prepare('SELECT count(*) AS n FROM messages').get()).not.toEqual({ n: 0 });
    });
    await eventually(async () => {
      expect(await textsOf(alice.first, 'bob')).toContain('held back');
    });
    db.exec('CREATE TABLE held AS SELECT * FROM messages; DELETE FROM messages');
    await alice.first.client.removeDevice((await deviceIds(alice.first))[1] ?? '');
    const again = await connect(await open('bob'));
    await alice.first.client.send('bob', 'after the removal');
    await messageWith(again, 'alice', 'after the removal');
    await eventually(async () => {
      expect(await kinds(again)).toContain('contact-device-removed');
    });
    await again.client.close();
    db.exec(
      'DROP TRIGGER keep; DROP TRIGGER to_first_device; INSERT INTO messages SELECT * FROM held',
    );
    const last = await connect(await open('bob'));
    await eventually(async () => {
      expect(await kinds(last)).toContain('decryption-failed');
    });
    expect(await textsOf(last, 'alice')).not.toContain('held back');
  });

  it('a server that keeps a newer list back is noticed', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    // The server shows Bob the list from before for as long as it can.
    db.exec(`CREATE TABLE old_lists AS SELECT * FROM device_lists`);
    await addDevice(alice);
    await bob.client.close();
    await alice.client.send('bob', 'Hello');
    await eventually(() => {
      expect(db.prepare('SELECT count(*) AS n FROM messages').get()).not.toEqual({ n: 0 });
    });
    db.exec('DELETE FROM device_lists; INSERT INTO device_lists SELECT * FROM old_lists');
    const again = await connect(await open('bob'));
    await messageWith(again, 'alice', 'Hello');
    await eventually(async () => {
      expect(await kinds(again)).toContain('contact-list-wrong');
    });
    expect(again.notices.map(({ event }) => event?.kind)).toContain('contact-list-wrong');
  });

  itPlain('two lists with the same number are noticed', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    const account = (await readStore('alice', 'account'))[0] as Account;
    const owner = { username: 'alice', identity: account.identity };
    const { number, devices } = await openDeviceList(owner, account.deviceList as SignedDeviceList);
    expect(number).toBe(1);
    // Someone with the key of Alice's first device made it, and showed it to Bob only.
    const other = await signDeviceList(account.signingPrivateKey, owner, {
      number,
      previous: null,
      at: Date.now() - 1000,
      devices,
    });
    await bob.client.close();
    await change<Contact>(bob, 'contacts', (contact) => ({ ...contact, deviceList: other }));
    const again = await connect(await open('bob'));
    await alice.client.send('bob', 'Hello');
    await messageWith(again, 'alice', 'Hello');
    await eventually(async () => {
      expect(await kinds(again)).toContain('contact-list-wrong');
    });
  });

  itPlain('a server cannot offer keys of its own for a device in the list', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    await online('mallory');
    await alice.client.close();
    const raw = await openDB('e2ee-chat:alice');
    await raw.clear('sessions');
    raw.close();
    // Everything fits together: keys, signatures and prekeys. Only the list says something else.
    const id = (name: string) => `(SELECT id FROM users WHERE username = '${name}')`;
    const keys = [
      'identity_key, identity_key_signature, signing_key, signed_prekey_id, signed_prekey',
      'signed_prekey_signature, signed_prekey_created_at',
    ].join(', ');
    db.exec(`UPDATE devices SET (${keys}) =
        (SELECT ${keys} FROM devices WHERE user_id = ${id('mallory')})
        WHERE user_id = ${id('bob')};
      DELETE FROM one_time_prekeys;
      DELETE FROM seen`);
    const again = await connect(await open('alice'));
    await again.client.send('bob', 'a secret');
    await eventually(() => {
      expect(again.errors.map(({ message }) => message)).toContainEqual(
        expect.stringContaining('signature on the prekey'),
      );
    });
    expect(db.prepare('SELECT count(*) AS n FROM seen').get()).toEqual({ n: 0 });
  });

  itPlain('a server that has lost the list, or shows an older one, changes nothing', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    const { user: second } = await addDevice(alice);
    await bob.client.send('alice', 'one');
    await messageWith(second, 'bob', 'one');
    const known = ((await readStore('bob', 'contacts')) as Contact[])[0]?.deviceList;
    await bob.client.close();
    db.exec('DELETE FROM device_lists WHERE number > 1');
    // Old enough to be asked for again.
    const again = await open('bob');
    vi.setSystemTime(Date.now() + 9 * 24 * 60 * 60_000);
    try {
      await connect(again);
      await again.client.send('alice', 'two');
      await eventually(async () => {
        expect(await kinds(again)).toContain('contact-list-wrong');
      });
      expect(((await readStore('bob', 'contacts')) as Contact[])[0]?.deviceList).toEqual(known);
    } finally {
      vi.useRealTimers();
    }
  });

  itPlain('linked devices get nothing while nobody has confirmed them for 45 days', async () => {
    const alice = await onTwoDevices('alice');
    const [, second] = await deviceIds(alice.first);
    const account = (await readStore('alice', 'account'))[0] as Account;
    const previous = account.deviceList as SignedDeviceList;
    const owner = { username: 'alice', identity: account.identity };
    const { number, devices } = await openDeviceList(owner, previous);
    const old = await signDeviceList(account.signingPrivateKey, owner, {
      number: number + 1,
      previous,
      at: Date.now() - 46 * 24 * 60 * 60_000,
      devices,
    });
    db.prepare(
      `INSERT INTO device_lists (user_id, number, body, signature)
       SELECT id, ?, ?, ? FROM users WHERE username = 'alice'`,
    ).run(number + 1, old.body, old.signature);
    const bob = await online('bob');
    await bob.client.addContact('alice');
    await bob.client.send('alice', 'Hello');
    await messageWith(alice.first, 'bob', 'Hello');
    await settled(bob);
    const to = db
      .prepare(
        `SELECT payload FROM seen WHERE sender = (SELECT id FROM users WHERE username = 'bob')`,
      )
      .all()
      .map(({ payload }) => readUnverifiedHeader(new Uint8Array(payload as Uint8Array)))
      .map(({ devices: named }) => named?.recipient);
    expect(to.length).toBeGreaterThan(0);
    expect(to).not.toContain(second);
  });
});
