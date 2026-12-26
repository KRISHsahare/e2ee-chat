/** What the devices of one account tell each other, besides messages. */
import { describe, expect, it, vi } from 'vitest';
import type { Contact, Session } from '../src/client/key-store.ts';
import { addDevice, onTwoDevices } from './devices.ts';
import {
  type TestUser,
  befriend,
  eventually,
  messageWith,
  messagesOf,
  online,
  open,
  connect,
  readStore,
  serverUrl,
  settled,
  startNetwork,
  textsOf,
} from './network.ts';
import { itPlain } from './passphrase.ts';

startNetwork({ devicesPerUser: 3 });
vi.setConfig({ testTimeout: 20_000 });

const serverFiles = () => `${serverUrl}/api/files/`;
const noErrors = (...users: TestUser[]) => {
  for (const user of users) expect(user.errors, user.name).toEqual([]);
};
const relation = async (user: TestUser, peer: string) => (await user.client.person(peer))?.relation;

describe('contacts', () => {
  it('can be asked and answered on any device, and all of them know', async () => {
    const alice = await onTwoDevices('alice');
    const bob = await onTwoDevices('bob');
    await alice.second.client.addContact('bob');
    await eventually(async () => {
      expect(await relation(alice.first, 'bob')).toBe('requested');
      expect(await relation(bob.first, 'alice')).toBe('incoming');
      expect(await relation(bob.second, 'alice')).toBe('incoming');
    });
    await bob.second.client.addContact('alice');
    await eventually(async () => {
      for (const user of [alice.first, alice.second]) {
        expect(await relation(user, 'bob')).toBe('accepted');
      }
      for (const user of [bob.first, bob.second]) {
        expect(await relation(user, 'alice')).toBe('accepted');
      }
    });
    await settled(alice.first, alice.second, bob.first, bob.second);
    noErrors(alice.first, alice.second, bob.first, bob.second);
  });

  it('that are blocked on one device are blocked on all', async () => {
    const alice = await onTwoDevices('alice');
    const bob = await online('bob');
    await befriend(alice.first, bob);
    // Nothing else may be on its way that would take the news along.
    await settled(alice.first, alice.second, bob);
    await alice.second.client.setBlocked('bob', true);
    await eventually(async () => {
      expect((await alice.first.client.person('bob'))?.isBlocked).toBe(true);
    });
    await expect(alice.first.client.send('bob', 'x')).rejects.toThrow();
    await bob.client.send('alice', 'Can you hear me?');
    await settled(alice.first, alice.second, bob);
    for (const user of [alice.first, alice.second]) {
      expect(await textsOf(user, 'bob')).toEqual([]);
    }
  });

  it('are known on a device that is linked later, with name and keys', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await bob.client.changeSettings({ name: 'Bob B.' });
    await befriend(alice, bob);
    await settled(alice, bob);
    await alice.client.changeSettings({ name: 'Alice A.' });
    const { user: second } = await addDevice(alice);
    await eventually(async () => {
      expect(await second.client.person('bob')).toMatchObject({
        relation: 'accepted',
        name: 'Bob B.',
      });
      expect((await second.client.settings()).name).toBe('Alice A.');
    });
    expect((await second.client.contact('bob'))?.safetyNumber).toBe(
      (await alice.client.contact('bob'))?.safetyNumber,
    );
  });
});

describe('messages that disappear', () => {
  it('start their time on all devices when one of them shows the message', async () => {
    const alice = await onTwoDevices('alice');
    const bob = await onTwoDevices('bob');
    await befriend(alice.first, bob.first);
    await alice.second.client.setTimer('bob', 3600);
    await eventually(async () => {
      for (const user of [alice.first, bob.first, bob.second]) {
        expect(await user.client.timer(user.name === 'alice' ? 'bob' : 'alice')).toBe(3600);
      }
    });
    await alice.first.client.send('bob', 'soon gone');
    await messageWith(bob.second, 'alice', 'soon gone');
    expect((await messageWith(bob.second, 'alice', 'soon gone')).disappearsAt).toBeUndefined();
    await messageWith(alice.second, 'bob', 'soon gone');
    // For the author it starts with the sending, also on the other device.
    await eventually(async () => {
      for (const user of [alice.first, alice.second]) {
        expect((await messageWith(user, 'bob', 'soon gone')).disappearsAt).toBeGreaterThan(0);
      }
    });
    await bob.first.client.markRead('alice');
    await eventually(async () => {
      for (const user of [bob.first, bob.second]) {
        expect((await messageWith(user, 'alice', 'soon gone')).disappearsAt).toBeGreaterThan(0);
      }
    });
    noErrors(alice.first, alice.second, bob.first, bob.second);
  });
});

describe('files', () => {
  it('are uploaded once, and every device can open and delete them', async () => {
    const alice = await onTwoDevices('alice');
    const bob = await onTwoDevices('bob');
    await befriend(alice.first, bob.first);
    const all = [alice.first, alice.second, bob.first, bob.second];
    const content = crypto.getRandomValues(new Uint8Array(5000));
    await alice.second.client.sendFile('bob', { kind: 'document', name: 'plan.bin', content });
    await eventually(async () => {
      for (const user of all) {
        const chat = user.name === 'alice' ? 'bob' : 'alice';
        const message = (await messagesOf(user, chat)).find(({ file }) => file);
        expect(message && (await user.client.openFile(message.seq))).toEqual(content);
      }
    });
    const uploads = all.flatMap(({ sent }) => sent).filter((one) => one.startsWith(serverFiles()));
    expect(new Set(uploads).size).toBe(1);
    const own = (await messagesOf(alice.first, 'bob')).find(({ file }) => file);
    await alice.first.client.deleteForAll('bob', own?.seq ?? 0);
    await eventually(async () => {
      for (const user of all) {
        const chat = user.name === 'alice' ? 'bob' : 'alice';
        expect((await messagesOf(user, chat)).some(({ isDeleted }) => isDeleted)).toBe(true);
      }
    });
    noErrors(...all);
  });
});

it('the longest message still fits into the copy for our own devices', async () => {
  const alice = await onTwoDevices('alice');
  const bob = await online('bob');
  await befriend(alice.first, bob);
  // Each of these needs the most space of all characters that are allowed.
  let text = '';
  for (let length = 40_000; length > 0 && text === ''; length -= 100) {
    try {
      await alice.first.client.send('bob', '€'.repeat(length));
      text = '€'.repeat(length);
    } catch {
      // Too long.
    }
  }
  expect(text.length).toBeGreaterThan(2000);
  await messageWith(bob, 'alice', text);
  await messageWith(alice.second, 'bob', text);
  noErrors(alice.first, alice.second, bob);
});

itPlain('sessions of the old format end 30 days after a contact has a list', async () => {
  const old: Parameters<typeof open>[1] = (send) => (input, init) =>
    (input as string).endsWith('/api/links') && init?.method === 'GET'
      ? Promise.resolve(Response.json({ isOn: false }))
      : send(input, init);
  const alice = await online('alice');
  const bob = await open('bob', old);
  await bob.client.signUp();
  await connect(bob);
  await befriend(alice, bob);
  await settled(alice, bob);
  const formats = async () =>
    ((await readStore('alice', 'sessions')) as Session[]).map(({ device }) => device);
  expect(await formats()).toEqual(['']);
  await bob.client.close();
  const updated = await connect(await open('bob'));
  await updated.client.send('alice', 'new');
  await messageWith(alice, 'bob', 'new');
  expect(await formats()).toHaveLength(2);
  expect(((await readStore('alice', 'contacts')) as Contact[])[0]?.listSince).toBeDefined();
  await alice.client.close();
  vi.setSystemTime(Date.now() + 31 * 24 * 60 * 60_000);
  try {
    const again = await open('alice');
    await connect(again);
    await eventually(async () => {
      expect(await formats()).not.toContain('');
    });
    expect(await formats()).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});
