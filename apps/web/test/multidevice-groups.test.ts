/** Groups whose members have several devices. */
import { describe, expect, it, vi } from 'vitest';
import { addDevice, onTwoDevices } from './devices.ts';
import {
  type TestUser,
  befriend,
  db,
  eventually,
  messageWith,
  messagesOf,
  online,
  settled,
  startNetwork,
  textsOf,
} from './network.ts';

startNetwork({ devicesPerUser: 3 });
vi.setConfig({ testTimeout: 20_000 });

/** Everybody has to be a contact of the first one already. */
async function makeGroup(first: TestUser, others: TestUser[]): Promise<string> {
  const chat = await first.client.createGroup(
    'Friends',
    others.map(({ name }) => name),
  );
  for (const other of others) {
    await eventually(async () => {
      expect((await other.client.group(chat))?.status).toBe('invited');
    });
    await other.client.joinGroup(chat);
  }
  return chat;
}

const members = async (user: TestUser, chat: string) =>
  (await user.client.group(chat))?.members
    .filter(({ hasJoined }) => hasJoined)
    .map(({ username }) => username)
    .sort();

const agree = (chat: string, users: TestUser[], names: string[]) =>
  eventually(async () => {
    for (const user of users) expect(await members(user, chat)).toEqual(names);
  });

const everyone = (users: TestUser[], chat: string, texts: string[]) =>
  eventually(async () => {
    for (const user of users) expect(await textsOf(user, chat)).toEqual(texts);
  });

const noErrors = (users: TestUser[]) => {
  for (const user of users) expect(user.errors, user.name).toEqual([]);
};

async function twoMembers() {
  const alice = await onTwoDevices('alice');
  const bob = await onTwoDevices('bob');
  await befriend(alice.first, bob.first);
  const all = [alice.first, alice.second, bob.first, bob.second];
  const chat = await makeGroup(alice.first, [bob.first]);
  await agree(chat, all, ['alice', 'bob']);
  await settled(...all);
  return { alice, bob, all, chat };
}

describe('a group of members with two devices each', () => {
  it('reaches all of them from all of them, once and in order', async () => {
    const { alice, bob, all, chat } = await twoMembers();
    const texts: string[] = [];
    for (const [user, text] of [
      [alice.first, 'one'],
      [bob.second, 'two'],
      [alice.second, 'three'],
      [bob.first, 'four'],
    ] as const) {
      await user.client.send(chat, text);
      texts.push(text);
      await everyone(all, chat, texts);
    }
    await settled(...all);
    // Sender and ID are the same everywhere, so edits and reactions find their message.
    const known = await Promise.all(
      all.map(async (user) =>
        (await messagesOf(user, chat)).filter(({ event }) => !event).map(({ id }) => id),
      ),
    );
    for (const ids of known) expect(ids).toEqual(known[0]);
    expect((await messageWith(alice.second, chat, 'three')).deliveries).toEqual({
      bob: 'delivered',
    });
    noErrors(all);
  });

  it('changes and reads together', async () => {
    const { alice, bob, all, chat } = await twoMembers();
    await alice.second.client.send(chat, 'Hello');
    await everyone(all, chat, ['Hello']);
    const unread = async (user: TestUser) =>
      (await user.client.conversations()).find(({ peer }) => peer === chat)?.unread;
    expect(await unread(bob.second)).toBeGreaterThan(0);
    await bob.first.client.markRead(chat);
    await eventually(async () => {
      expect(await unread(bob.second)).toBe(0);
      expect((await messageWith(alice.second, chat, 'Hello')).status).toBe('read');
    });
    const { seq } = await messageWith(alice.first, chat, 'Hello');
    await alice.first.client.editMessage(chat, seq, 'Hello all');
    await everyone(all, chat, ['Hello all']);
    await bob.second.client.react(
      chat,
      (await messageWith(bob.second, chat, 'Hello all')).seq,
      '👍',
    );
    await eventually(async () => {
      for (const user of all) {
        expect((await messageWith(user, chat, 'Hello all')).reactions?.['bob']?.emoji).toBe('👍');
      }
    });
    noErrors(all);
  });

  it('can only be managed on the first device', async () => {
    const { alice, bob, all, chat } = await twoMembers();
    for (const attempt of [
      () => alice.second.client.describeGroup(chat, 'Other', ''),
      () => alice.second.client.invite(chat, ['carol']),
      () => alice.second.client.removeMember(chat, 'bob'),
      () => alice.second.client.createGroup('New', ['bob']),
      () => bob.second.client.leaveGroup(chat),
    ]) {
      await expect(attempt()).rejects.toThrow('first device');
    }
    await alice.first.client.describeGroup(chat, 'Other', '');
    await eventually(async () => {
      for (const user of all) expect((await user.client.group(chat))?.name).toBe('Other');
    });
  });

  it('sends nothing more to any device of a member who was removed', async () => {
    const { alice, bob, all, chat } = await twoMembers();
    const carol = await online('carol');
    await befriend(alice.first, carol);
    await alice.first.client.invite(chat, ['carol']);
    await eventually(async () => {
      expect((await carol.client.group(chat))?.status).toBe('invited');
    });
    await carol.client.joinGroup(chat);
    await agree(chat, [...all, carol], ['alice', 'bob', 'carol']);
    await alice.first.client.removeMember(chat, 'bob');
    await agree(chat, [alice.first, alice.second, carol], ['alice', 'carol']);
    await settled(...all, carol);
    db.exec('DELETE FROM seen');
    // Also not from a linked device, or from a member who never managed anything.
    await alice.second.client.send(chat, 'without Bob');
    await everyone([alice.first, alice.second, carol], chat, ['without Bob']);
    await carol.client.send(chat, 'nor here');
    await everyone([alice.first, alice.second, carol], chat, ['without Bob', 'nor here']);
    await settled(...all, carol);
    const toBob = db
      .prepare(
        `SELECT count(*) AS n FROM seen WHERE recipient = (SELECT id FROM users WHERE username = 'bob')`,
      )
      .get();
    expect(toBob).toEqual({ n: 0 });
    for (const user of [bob.first, bob.second]) {
      expect((await user.client.group(chat))?.status).not.toBe('joined');
      await expect(user.client.send(chat, 'Still here?')).rejects.toThrow();
    }
  });
});

it('a device that is linked later knows the group, and the members reach it', async () => {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await befriend(alice, bob);
  const chat = await makeGroup(alice, [bob]);
  await agree(chat, [alice, bob], ['alice', 'bob']);
  await alice.client.send(chat, 'before');
  await messageWith(bob, chat, 'before');
  const { user: second } = await addDevice(bob);
  await agree(chat, [second], ['alice', 'bob']);
  await second.client.send(chat, 'from the new one');
  await everyone([alice, bob], chat, ['before', 'from the new one']);
  await alice.client.send(chat, 'to everyone');
  await everyone([second], chat, ['from the new one', 'to everyone']);
  noErrors([alice, bob, second]);
});
