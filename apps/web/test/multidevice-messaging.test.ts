/** Messages between accounts with several devices, through the real server. */
import { readUnverifiedHeader } from '@e2ee-chat/crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Contact, OutboxEntry } from '../src/client/key-store.ts';
import { addDevice, onTwoDevices, reload } from './devices.ts';
import {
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
  settled,
  startNetwork,
  textsOf,
} from './network.ts';
import { itPlain } from './passphrase.ts';

startNetwork({ devicesPerUser: 3 });
// Each test signs up two accounts and links two devices first.
vi.setConfig({ testTimeout: 20_000 });

/** Alice and Bob with two devices each, who accepted each other. */
async function fourDevices() {
  const alice = await onTwoDevices('alice');
  const bob = await onTwoDevices('bob');
  await befriend(alice.first, bob.first);
  const all = [alice.first, alice.second, bob.first, bob.second];
  await settled(...all);
  return { alice, bob, all };
}

const everyone = async (users: TestUser[], chats: string[], texts: string[]) =>
  eventually(async () => {
    for (const [index, user] of users.entries()) {
      expect(await textsOf(user, chats[index] ?? ''), `device ${String(index)}`).toEqual(texts);
    }
  });

/** The header of every message that the server got, oldest first. */
const seenByServer = () =>
  db
    .prepare('SELECT payload FROM seen')
    .all()
    .map(({ payload }) => readUnverifiedHeader(new Uint8Array(payload as Uint8Array)));
const forget = () => {
  db.exec('DELETE FROM seen');
};
const waiting = () =>
  db.prepare('SELECT device_id AS device, count(*) AS n FROM messages GROUP BY device_id').all();
const noErrors = (...users: TestUser[]) => {
  for (const user of users) expect(user.errors, user.name).toEqual([]);
};

describe('two accounts with two devices each', () => {
  it('reach every device from every device, once and in order', async () => {
    const { alice, bob, all } = await fourDevices();
    const chats = ['bob', 'bob', 'alice', 'alice'];
    const texts: string[] = [];
    for (const [from, to, text] of [
      [alice.first, 'bob', 'from the first of alice'],
      [alice.second, 'bob', 'from the second of alice'],
      [bob.first, 'alice', 'from the first of bob'],
      [bob.second, 'alice', 'from the second of bob'],
      [alice.second, 'bob', 'and again'],
    ] as const) {
      await from.client.send(to, text);
      texts.push(text);
      await everyone(all, chats, texts);
    }
    await settled(...all);
    const ours = await messagesOf(alice.first, 'bob');
    expect(ours.map(({ status }) => status === 'received')).toEqual([
      false,
      false,
      true,
      true,
      false,
    ]);
    noErrors(...all);
  });

  it('send one copy to each device, in format 4 and with the same ID', async () => {
    const { alice, all } = await fourDevices();
    forget();
    await alice.second.client.send('bob', 'Hello');
    await settled(...all);
    const id = (await messageWith(alice.first, 'bob', 'Hello')).id;
    const copies = seenByServer().filter(
      ({ messageId }) => Buffer.from(messageId).toString('hex') === id,
    );
    expect(copies.map(({ version, recipientId }) => [version, recipientId]).sort()).toEqual([
      [4, 'alice'],
      [4, 'bob'],
      [4, 'bob'],
    ]);
    const { devices } = await alice.second.client.ownDevices();
    expect(new Set(copies.map((copy) => copy.devices?.sender))).toEqual(new Set([devices[1]?.id]));
    expect(new Set(copies.map((copy) => copy.devices?.recipient)).size).toBe(3);
  });

  it('keep the safety number, the same on all four', async () => {
    const { all } = await fourDevices();
    const numbers = await Promise.all(
      all.map(async ({ client, name }) => {
        return (await client.contact(name === 'alice' ? 'bob' : 'alice'))?.safetyNumber;
      }),
    );
    expect(numbers[0]).toMatch(/^\d{60}$/);
    expect(new Set(numbers).size).toBe(1);
  });

  it('show edits, reactions, pins and deletions everywhere', async () => {
    const { alice, bob, all } = await fourDevices();
    const chats = ['bob', 'bob', 'alice', 'alice'];
    await alice.first.client.send('bob', 'first');
    await alice.first.client.send('bob', 'second');
    await everyone(all, chats, ['first', 'second']);
    // From another device than the one that wrote it.
    const mine = await messageWith(alice.second, 'bob', 'first');
    await alice.second.client.editMessage('bob', mine.seq, 'edited');
    await everyone(all, chats, ['edited', 'second']);
    const theirs = await messageWith(bob.second, 'alice', 'edited');
    await bob.second.client.react('alice', theirs.seq, '👍');
    await bob.first.client.pin(
      'alice',
      (await messageWith(bob.first, 'alice', 'edited')).seq,
      true,
    );
    await eventually(async () => {
      for (const [index, user] of all.entries()) {
        const [message] = await messagesOf(user, chats[index] ?? '');
        expect(message?.reactions?.['bob']?.emoji).toBe('👍');
        expect(message?.isPinned).toBe(true);
      }
    });
    await alice.second.client.deleteForAll('bob', mine.seq);
    await eventually(async () => {
      for (const [index, user] of all.entries()) {
        expect((await messagesOf(user, chats[index] ?? ''))[0]?.isDeleted).toBe(true);
      }
    });
    noErrors(...all);
  });

  it('learn on every device what was read on one, and clear the badge', async () => {
    const { alice, bob, all } = await fourDevices();
    const unread = async (user: TestUser) =>
      (await user.client.conversations()).find(({ peer }) => peer === 'alice')?.unread;
    await alice.first.client.send('bob', 'Read me');
    await settled(...all);
    expect([await unread(bob.first), await unread(bob.second)]).toEqual([
      await unread(bob.second),
      await unread(bob.first),
    ]);
    expect(await unread(bob.first)).toBeGreaterThan(0);
    const status = async (user: TestUser) => (await messagesOf(user, 'bob'))[0]?.status;
    // Only the device that sent it hears that it was delivered.
    expect([await status(alice.first), await status(alice.second)]).toEqual(['delivered', 'sent']);
    await bob.second.client.markRead('alice');
    await eventually(async () => {
      expect(await unread(bob.first)).toBe(0);
      expect([await status(alice.first), await status(alice.second)]).toEqual(['read', 'read']);
    });
  });

  it('clear the badge of the other device even if nobody else is told about reading', async () => {
    const { alice, bob, all } = await fourDevices();
    await bob.first.client.changeSettings({ sendsRead: false });
    await alice.first.client.send('bob', 'Read me');
    await settled(...all);
    await bob.first.client.markRead('alice');
    await settled(...all);
    const [chat] = await bob.second.client.conversations();
    expect(chat?.unread).toBe(0);
    expect((await messagesOf(alice.first, 'bob'))[0]?.status).toBe('delivered');
  });

  it('sort out messages that are sent at the same moment', async () => {
    const { alice, bob, all } = await fourDevices();
    const sending: Promise<unknown>[] = [];
    const expected: string[] = [];
    for (let round = 0; round < 5; round++) {
      for (const [index, user] of all.entries()) {
        const text = `${String(index)}-${String(round)}`;
        expected.push(text);
        sending.push(user.client.send(index < 2 ? 'bob' : 'alice', text));
      }
    }
    await Promise.all(sending);
    await settled(...all);
    for (const [index, user] of all.entries()) {
      const texts = await textsOf(user, index < 2 ? 'bob' : 'alice');
      expect([...texts].sort()).toEqual([...expected].sort());
      // Those of one device stay in the order in which it wrote them.
      for (const device of [0, 1, 2, 3]) {
        const own = texts.filter((text) => text.startsWith(`${String(device)}-`));
        expect(own).toEqual([...own].sort());
      }
    }
    noErrors(...all);
    expect(
      alice.first.notices.concat(bob.first.notices).filter(({ kind }) => kind === 'security'),
    ).toEqual([]);
  });
});

describe('a device that is offline', () => {
  it('has a queue of its own, and catches up later', async () => {
    const { alice, bob, all } = await fourDevices();
    await bob.second.client.close();
    const others = [alice.first, alice.second, bob.first];
    const chats = ['bob', 'bob', 'alice'];
    await alice.first.client.send('bob', 'one');
    await everyone(others, chats, ['one']);
    await alice.second.client.send('bob', 'two');
    await everyone(others, chats, ['one', 'two']);
    await bob.first.client.send('alice', 'three');
    await everyone(others, chats, ['one', 'two', 'three']);
    // One device has it, so it was delivered.
    await eventually(async () => {
      expect((await messagesOf(alice.first, 'bob'))[0]?.status).toBe('delivered');
    });
    // Receipts to the devices that are online may still be on their way.
    await eventually(() => {
      expect(waiting()).toHaveLength(1);
    });
    const back = await reload(bob.browser);
    await eventually(async () => {
      expect(await textsOf(back, 'alice')).toEqual(['one', 'two', 'three']);
    });
    await settled(...all.slice(0, 3), back);
    expect(waiting()).toEqual([]);
    expect(await back.client.contact('alice')).toMatchObject({ missingMessages: 0 });
  });

  it('gets each message once, even if the server repeats it', async () => {
    const { alice, bob, all } = await fourDevices();
    db.exec(`CREATE TABLE again AS SELECT * FROM messages;
      CREATE TRIGGER copy AFTER INSERT ON messages BEGIN INSERT INTO again
      SELECT * FROM messages WHERE seq = NEW.seq; END`);
    await alice.first.client.send('bob', 'once');
    await settled(...all);
    db.exec(`DROP TRIGGER copy; DROP TRIGGER keep; DROP TRIGGER to_first_device;
      INSERT INTO messages SELECT * FROM again`);
    expect(waiting().length).toBeGreaterThan(2);
    await alice.second.client.close();
    await bob.second.client.close();
    const users = [await connect(await open('alice')), await connect(await open('bob'))];
    await eventually(async () => {
      expect(await textsOf(users[0] as TestUser, 'bob')).toEqual(['once']);
      expect(await textsOf(users[1] as TestUser, 'alice')).toEqual(['once']);
    });
    noErrors(...users);
  });
});

describe('a restart', () => {
  itPlain('while copies are on their way sends the same ones, and loses none', async () => {
    const { alice, bob } = await fourDevices();
    // The connection breaks after the first copy.
    const socket = alice.first.sockets.at(-1);
    if (!socket) throw new Error('Not connected');
    const send = socket.send.bind(socket);
    let copies = 0;
    socket.send = (data: string) => {
      if (data.includes('"type":"send"') && (copies += 1) > 1) {
        void alice.first.client.close();
        return;
      }
      send(data);
    };
    await alice.first.client.send('bob', 'Here?');
    await eventually(() => {
      expect(copies).toBeGreaterThan(1);
    });
    await alice.first.client.close();
    // One copy arrived, and the others are still here, already encrypted.
    const outbox = (await readStore('alice', 'outbox')) as OutboxEntry[];
    const payloads = outbox.flatMap(({ copies: all }) => all ?? []);
    expect(payloads.length).toBeGreaterThan(0);
    const back = await connect(await open('alice'));
    await eventually(async () => {
      expect(await textsOf(bob.first, 'alice')).toEqual(['Here?']);
      expect(await textsOf(bob.second, 'alice')).toEqual(['Here?']);
      expect(await textsOf(alice.second, 'bob')).toEqual(['Here?']);
    });
    await settled(back, alice.second, bob.first, bob.second);
    noErrors(bob.first, bob.second, alice.second);
  });
});

describe('a new device', () => {
  it('gets what is sent from then on, also by contacts who did not know of it', async () => {
    const alice = await online('alice');
    const bob = await online('bob');
    await befriend(alice, bob);
    await alice.client.send('bob', 'before');
    await settled(alice, bob);
    const { user: second } = await addDevice(bob);
    await alice.client.send('bob', 'after');
    await eventually(async () => {
      expect(await textsOf(second, 'alice')).toEqual(['after']);
    });
    expect(await textsOf(bob, 'alice')).toEqual(['before', 'after']);
    // Alice is told, in the chat and in her list of events.
    const events = (await alice.client.messages('bob')).flatMap(({ event }) => event ?? []);
    expect(events).toContainEqual({ kind: 'device-added', by: 'bob' });
    expect((await alice.client.securityEvents()).map(({ kind }) => kind)).toContain(
      'contact-device-added',
    );
    noErrors(alice, bob, second);
  });

  itPlain('does not touch what the user has verified', async () => {
    const alice = await online('alice');
    const bob = await online('bob');
    await befriend(alice, bob);
    await alice.client.markVerified('bob');
    const before = await alice.client.contact('bob');
    await addDevice(bob);
    await alice.client.send('bob', 'after');
    await settled(alice, bob);
    expect(await alice.client.contact('bob')).toEqual(before);
    const [contact] = (await readStore('alice', 'contacts')) as Contact[];
    expect(contact?.isVerified).toBe(true);
    expect(contact?.deviceList).toBeDefined();
  });
});

describe('a removed device', () => {
  it.each(['online', 'offline'])('gets nothing that is sent afterwards (%s)', async (state) => {
    const { alice, bob, all } = await fourDevices();
    await alice.first.client.send('bob', 'before');
    await settled(...all);
    if (state === 'offline') {
      await bob.second.client.close();
      // Waits for the device, and is deleted together with it.
      await alice.first.client.send('bob', 'still waiting');
      await eventually(() => {
        expect(waiting()).toHaveLength(1);
      });
    }
    const [, device] = (await bob.first.client.ownDevices()).devices;
    await bob.first.client.removeDevice(device?.id ?? '');
    forget();
    await alice.second.client.send('bob', 'after');
    await eventually(async () => {
      expect(await textsOf(bob.first, 'alice')).toContain('after');
      expect(await textsOf(alice.first, 'bob')).toContain('after');
    });
    await bob.first.client.send('alice', 'answer');
    await eventually(async () => {
      expect((await textsOf(bob.first, 'alice')).slice(-2)).toEqual(['after', 'answer']);
      expect((await textsOf(alice.first, 'bob')).slice(-2)).toEqual(['after', 'answer']);
    });
    await settled(alice.first, alice.second, bob.first);
    expect(seenByServer().map(({ devices }) => devices?.recipient)).not.toContain(device?.id);
    expect(seenByServer().length).toBeGreaterThan(3);
    // Even when it comes back, it cannot log in and gets nothing.
    if (state === 'offline') await expect(reload(bob.browser)).rejects.toBeDefined();
    // It keeps what it had. Nobody can take that back.
    expect(await textsOf(bob.browser.user as TestUser, 'alice')).toEqual(['before']);
    const events = (await alice.second.client.messages('bob')).flatMap(({ event }) => event ?? []);
    expect(events).toContainEqual({ kind: 'device-removed', by: 'bob' });
  });

  itPlain('has no sessions left with contacts', async () => {
    const { alice, bob, all } = await fourDevices();
    await alice.first.client.send('bob', 'before');
    await settled(...all);
    const devices = async () =>
      new Set(
        ((await readStore('alice', 'sessions')) as { peer: string; device: string }[])
          .filter(({ peer }) => peer === 'bob')
          .map(({ device }) => device),
      );
    expect((await devices()).size).toBe(2);
    const [, device] = (await bob.first.client.ownDevices()).devices;
    await bob.first.client.removeDevice(device?.id ?? '');
    await alice.first.client.send('bob', 'after');
    await eventually(async () => {
      expect(await devices()).not.toContain(device?.id);
    });
  });
});
