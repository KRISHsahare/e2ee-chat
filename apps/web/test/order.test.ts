/** What a server gains by delivering something old after something newer. */
import { describe, expect, it, vi } from 'vitest';
import { onTwoDevices } from './devices.ts';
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
  sendRaw,
  settled,
  startNetwork,
} from './network.ts';

startNetwork({ devicesPerUser: 3 });
vi.setConfig({ testTimeout: 20_000 });

const waiting = () => db.prepare('SELECT * FROM messages ORDER BY seq').all();

/** Both happen while the reader is away, and the server delivers the second one first. */
async function swapped(
  reader: TestUser,
  first: () => Promise<void>,
  second: () => Promise<void>,
): Promise<TestUser> {
  await reader.client.close();
  for (const [index, happen] of [first, second].entries()) {
    await happen();
    await eventually(() => {
      expect(waiting()).toHaveLength(index + 1);
    });
    await new Promise((resolve) => setTimeout(resolve, 5)); // Not in the same millisecond.
  }
  const rows = waiting();
  db.exec('DELETE FROM messages');
  for (const { seq: _seq, ...row } of rows.reverse()) {
    const names = Object.keys(row);
    db.prepare(
      `INSERT INTO messages (${names.join()}) VALUES (${names.map(() => '?').join()})`,
    ).run(...Object.values(row));
  }
  const again = await connect(await open(reader.name));
  await eventually(() => {
    expect(waiting()).toHaveLength(0);
  });
  return again;
}

describe('the server cannot bring back', () => {
  it('an old profile', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    const again = await swapped(
      alice,
      () => sendRaw(bob, 'alice', { type: 'profile', name: 'Old', about: 'old', groups: 2 }),
      () => sendRaw(bob, 'alice', { type: 'profile', name: 'New', about: 'new' }),
    );
    const person = await again.client.person('bob');
    expect(person).toMatchObject({ name: 'New', about: 'new' });
    expect(person?.groups).toBeUndefined();
  });

  it('an old pin', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await alice.client.send('bob', 'The plan');
    const { id } = await messageWith(bob, 'alice', 'The plan');
    await settled(alice, bob);
    const again = await swapped(
      alice,
      () => sendRaw(bob, 'alice', { type: 'pin', id, isPinned: true }),
      () => sendRaw(bob, 'alice', { type: 'pin', id, isPinned: false }),
    );
    expect((await messagesOf(again, 'bob'))[0]?.isPinned).toBe(false);
  });

  it('a contact that was blocked on another device', async () => {
    const alice = await onTwoDevices('alice');
    const bob = await online('bob');
    await befriend(alice.first, bob);
    await settled(alice.first, alice.second, bob);
    const { client } = alice.second;
    const again = await swapped(
      alice.first,
      () => client.setBlocked('bob', false),
      () => client.setBlocked('bob', true),
    );
    expect((await again.client.person('bob'))?.isBlocked).toBe(true);
  });
});
