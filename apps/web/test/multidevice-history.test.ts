/** Chats from before a device was linked. The user decides whether they go there. */
import { describe, expect, it, vi } from 'vitest';
import { addDevice, onTwoDevices, reload } from './devices.ts';
import {
  type TestUser,
  befriend,
  db,
  eventually,
  messageWith,
  online,
  settled,
  startNetwork,
  textsOf,
} from './network.ts';

startNetwork({ devicesPerUser: 3 });
vi.setConfig({ testTimeout: 20_000 });

const kinds = async ({ client }: TestUser) =>
  (await client.securityEvents()).map(({ kind }) => kind);
const filesOnServer = () =>
  (db.prepare('SELECT count(*) AS n FROM files').get() as { n: number }).n;

async function chatWithHistory() {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await befriend(alice, bob);
  await alice.client.send('bob', 'one');
  await messageWith(bob, 'alice', 'one');
  await bob.client.send('alice', 'two');
  await messageWith(alice, 'bob', 'two');
  await alice.client.markVerified('bob');
  await alice.client.setTimer('bob', 3600);
  await alice.client.send('bob', 'gone in an hour');
  await messageWith(bob, 'alice', 'gone in an hour');
  await alice.client.setTimer('bob', null);
  await settled(alice, bob);
  return { alice, bob };
}

describe('earlier chats', () => {
  it('stay where they are, unless the user wants them on the new device', async () => {
    const { alice, bob } = await chatWithHistory();
    const { user: second } = await addDevice(alice);
    await bob.client.send('alice', 'new');
    await messageWith(second, 'bob', 'new');
    await settled(alice, bob, second);
    expect(await textsOf(second, 'bob')).toEqual(['new']);
    expect(filesOnServer()).toBe(0);
    expect(await kinds(alice)).not.toContain('history-sent');
  });

  it('go there encrypted, above what is new, and are deleted from the server', async () => {
    const { alice, bob } = await chatWithHistory();
    const { user: second } = await addDevice(alice, true);
    await bob.client.send('alice', 'three');
    await eventually(async () => {
      expect(await textsOf(second, 'bob')).toEqual(['one', 'two', 'three']);
    });
    expect(await kinds(alice)).toContain('history-sent');
    expect(await kinds(second)).toContain('history-received');
    // Compared once is compared on all devices, because the keys are the same.
    expect((await second.client.contact('bob'))?.isVerified).toBe(true);
    await eventually(() => {
      expect(filesOnServer()).toBe(0);
    });
    const sent = alice.sent.join('');
    for (const secret of ['gone in an hour', '"conversations"']) expect(sent).not.toContain(secret);
    // Everything that works in a chat works with them.
    expect((await second.client.search('one')).map(({ text }) => text)).toEqual(['one']);
    const { seq } = await messageWith(second, 'bob', 'one');
    await second.client.editMessage('bob', seq, 'one, edited');
    await messageWith(bob, 'alice', 'one, edited');
    await messageWith(alice, 'bob', 'one, edited');
    expect([...alice.errors, ...bob.errors, ...second.errors]).toEqual([]);
  });

  it('that arrive damaged change nothing, and the user is told', async () => {
    const { alice, bob } = await chatWithHistory();
    let isDamaged = false;
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const response = await real(input, init);
      const isFile = (input as string).includes('/api/files/') && init?.method === undefined;
      if (!isFile || !response.ok) return response;
      const data = new Uint8Array(await response.arrayBuffer());
      data[20] = (data[20] ?? 0) ^ 1;
      isDamaged = true;
      return new Response(data, response);
    });
    const { user: second } = await addDevice(alice, true);
    await eventually(async () => {
      expect(await kinds(second)).toContain('history-failed');
    });
    expect(isDamaged).toBe(true);
    await bob.client.send('alice', 'new');
    await messageWith(second, 'bob', 'new');
    expect(await textsOf(second, 'bob')).toEqual(['new']);
  });

  it('come later if a device was closed in between', async () => {
    const { alice, bob } = await chatWithHistory();
    let isAway = true;
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
      isAway && (input as string).includes('/api/files/')
        ? Promise.reject(new TypeError('Failed to fetch'))
        : real(input, init),
    );
    const { user: second, browser } = await addDevice(alice, true);
    await bob.client.send('alice', 'new');
    await messageWith(second, 'bob', 'new');
    isAway = false;
    const back = await reload(browser);
    await eventually(async () => {
      expect(await textsOf(back, 'bob')).toEqual(['one', 'two', 'new']);
    });
  });
});

it('a third device gets chats that were partly written on the second', async () => {
  const alice = await onTwoDevices('alice');
  const bob = await online('bob');
  await befriend(alice.first, bob);
  await alice.second.client.send('bob', 'from the second');
  await messageWith(bob, 'alice', 'from the second');
  await settled(alice.first, alice.second, bob);
  const { user: third } = await addDevice(alice.first, true);
  await eventually(async () => {
    expect(await textsOf(third, 'bob')).toEqual(['from the second']);
  });
});
