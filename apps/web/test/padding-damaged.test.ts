/**
 * Padding and sizes from a faulty or hostile app or server. Nothing may disappear without a trace,
 * and the chat has to go on. See docs/MESSAGE_PADDING_DESIGN.md.
 */
import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '../../server/src/config.ts';
import type * as ContentModule from '../src/client/content.ts';
import { onTwoDevices } from './devices.ts';
import {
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
} from './network.ts';

/** What the sender's app does with the padded text before it encrypts it. */
const sender = vi.hoisted(() => ({ change: (padded: string) => padded }));
vi.mock('../src/client/content.ts', async (original) => {
  const real = await original<typeof ContentModule>();
  const encodeContent: typeof real.encodeContent = (content, list) =>
    sender.change(real.encodeContent(content, list));
  return { ...real, encodeContent };
});

startNetwork({ devicesPerUser: 3 });
beforeEach(() => {
  sender.change = (padded) => padded;
});

const waiting = () => (db.prepare('SELECT count(*) AS n FROM messages').get() as { n: number }).n;

describe('padding that is no padding', () => {
  const damages: [string, (padded: string) => string][] = [
    ['a letter at the end', (padded) => `${padded.slice(0, -1)}x`],
    ['a zero byte at the end', (padded) => `${padded.slice(0, -1)}\0`],
    ['zero bytes only', (padded) => padded.trimEnd().padEnd(padded.length, '\0')],
    ['a second content', (padded) => padded.trimEnd().padEnd(padded.length, '{"type":"text"}')],
    ['spaces only', (padded) => ' '.repeat(padded.length)],
  ];

  it('is refused and shown, and the next messages arrive in both directions', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    for (const [index, [name, damage]] of damages.entries()) {
      const isShort = (padded: string) => padded.includes('hidden');
      sender.change = (padded) => (isShort(padded) ? damage(padded) : padded);
      await alice.client.send('bob', `hidden ${String(index)}`);
      await alice.client.send('bob', `after ${name}`);
      await messageWith(bob, 'alice', `after ${name}`);
      const rows = await messagesOf(bob, 'alice');
      expect(rows.filter(({ text }) => text.includes('hidden'))).toEqual([]);
      expect(rows.filter(({ status }) => status === 'unsupported').length, name).toBe(index + 1);
      await bob.client.send('alice', `answer to ${name}`);
      await messageWith(alice, 'bob', `answer to ${name}`);
    }
    await settled(alice, bob);
    expect(bob.errors).toEqual([]);
  });

  it('does the same between devices of one account', async () => {
    const alice = await onTwoDevices('alice');
    const bob = await online('bob');
    await befriend(alice.first, bob);
    await settled(alice.first, alice.second, bob);
    sender.change = (padded) => (padded.includes('hidden') ? `${padded.slice(0, -1)}x` : padded);
    await alice.first.client.send('bob', 'hidden');
    await alice.first.client.send('bob', 'after');
    await messageWith(bob, 'alice', 'after');
    await messageWith(alice.second, 'bob', 'after');
  });
});

it('other sizes and white space are read, because the sizes may change', async () => {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await befriend(alice, bob);
  await settled(alice, bob);
  const others: ((padded: string) => string)[] = [
    (padded) => padded.trimEnd().padEnd(padded.length, ' \t\r\n'),
    (padded) => padded.trimEnd().padStart(padded.length, ' '),
  ];
  for (const [index, change] of others.entries()) {
    sender.change = change;
    await alice.client.send('bob', `other ${String(index)}`);
    await messageWith(bob, 'alice', `other ${String(index)}`);
  }
});

describe('a server that sends more than a message can have', () => {
  /** Puts bytes into the queue that no honest server accepts. */
  async function receive(payload: Uint8Array) {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    await bob.client.close();
    await alice.client.send('bob', 'replaced');
    await eventually(() => {
      expect(waiting()).toBe(1);
    });
    db.prepare('UPDATE messages SET payload = ?').run(payload);
    const again = await connect(await open('bob'));
    await eventually(() => {
      expect(waiting()).toBe(0);
    });
    await alice.client.send('bob', 'afterwards');
    await messageWith(again, 'alice', 'afterwards');
    return again;
  }
  const unknownVersion = (size: number) => Uint8Array.from([99, ...randomBytes(size - 1)]);

  it.each([2, 1024 * 1024])(
    'cannot fill the storage with %i bytes too many, and the chat shows it',
    async (more) => {
      const bob = await receive(unknownVersion(LIMITS.payloadBytes + more));
      expect(await readStore('bob', 'later')).toEqual([]);
      expect((await messagesOf(bob, 'alice')).map(({ status }) => status)).toContain('unreadable');
    },
  );

  it('but the largest one that is allowed is kept for an update', async () => {
    const bob = await receive(unknownVersion(LIMITS.payloadBytes));
    expect(await readStore('bob', 'later')).toHaveLength(1);
    expect((await messagesOf(bob, 'alice')).map(({ status }) => status)).toContain('unsupported');
  });
});
