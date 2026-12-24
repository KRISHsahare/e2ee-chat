/** Messages that are deleted on every device some time after they were sent or read. */
import { describe, expect, it, vi } from 'vitest';
import {
  type TestUser,
  befriend,
  connect,
  eventually,
  messageWith,
  messagesOf,
  online,
  open,
  readStore,
  sendRaw,
  settled,
  startNetwork,
  textsOf,
} from './network.ts';
import { itPlain } from './passphrase.ts';

startNetwork();

const FIVE = 5;

async function friends(): Promise<[TestUser, TestUser]> {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await befriend(alice, bob);
  await settled(alice, bob);
  return [alice, bob];
}

async function setTimer(seconds: number | null, from: TestUser, to: TestUser): Promise<void> {
  await from.client.setTimer(to.name, seconds);
  await eventually(async () => {
    expect(await to.client.timer(from.name)).toBe(seconds);
  });
}

const realNow = Date.now.bind(Date);

/** Moves the clock of every app forward. Real timers keep running. */
function skip(seconds: number): void {
  const offset = Date.now() - realNow() + seconds * 1000;
  vi.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
}

const eventsOf = async ({ client }: TestUser, chat: string) =>
  (await client.messages(chat)).flatMap(({ event }) => (event?.kind === 'timer' ? [event] : []));

describe('disappearing messages', () => {
  it('go on both devices, each at its own time, and leave nothing behind', async () => {
    const [alice, bob] = await friends();
    await setTimer(FIVE, alice, bob);
    expect(await eventsOf(bob, 'alice')).toEqual([{ kind: 'timer', by: 'alice', expiresIn: FIVE }]);
    await alice.client.send('bob', 'burn this');
    const received = await messageWith(bob, 'alice', 'burn this');
    // Not read yet, so its time has not started.
    expect(received).toMatchObject({ expiresIn: FIVE });
    expect(received.disappearsAt).toBeUndefined();
    await settled(alice, bob);

    skip(FIVE + 1);
    alice.client.wake();
    bob.client.wake();
    await eventually(async () => {
      expect(await messagesOf(alice, 'bob')).toEqual([]);
    });
    expect(await textsOf(bob, 'alice')).toEqual(['burn this']);

    await bob.client.markRead('alice');
    expect((await messageWith(bob, 'alice', 'burn this')).disappearsAt).toBeGreaterThan(Date.now());
    skip(FIVE + 1);
    bob.client.wake();
    await eventually(async () => {
      expect(await messagesOf(bob, 'alice')).toEqual([]);
    });
    // The app hides it at once, and deletes it a moment later.
    await eventually(async () => {
      for (const { name } of [alice, bob]) {
        for (const store of ['messages', 'outbox', 'early', 'held', 'conversations']) {
          expect(JSON.stringify(await readStore(name, store))).not.toContain('burn this');
        }
        expect(await readStore(name, 'disappearing')).toEqual([]);
      }
    });
  });

  it('go by themselves while the app is open', async () => {
    const [alice, bob] = await friends();
    await setTimer(FIVE, bob, alice);
    await alice.client.send('bob', 'short');
    await messageWith(bob, 'alice', 'short');
    await bob.client.markRead('alice');
    await vi.waitFor(
      async () => {
        expect(await messagesOf(alice, 'bob')).toEqual([]);
        expect(await messagesOf(bob, 'alice')).toEqual([]);
      },
      { timeout: 9000 },
    );
  }, 15_000);

  it('are deleted when an app is opened again after their time', async () => {
    const [alice, bob] = await friends();
    await setTimer(60, alice, bob);
    await alice.client.send('bob', 'while away');
    await messageWith(bob, 'alice', 'while away');
    await bob.client.markRead('alice');
    await bob.client.close();
    skip(61);
    const again = await open('bob');
    // Before anything was cleaned up, it is already not shown.
    expect(await messagesOf(again, 'alice')).toEqual([]);
    await connect(again);
    await eventually(async () => {
      expect(await readStore('bob', 'disappearing')).toEqual([]);
    });
  });

  it('reach someone who was offline for longer than their time', async () => {
    const [alice, bob] = await friends();
    await setTimer(60, alice, bob);
    await bob.client.close();
    await alice.client.send('bob', 'read me first');
    await eventually(async () => {
      expect((await messagesOf(alice, 'bob'))[0]?.status).toBe('sent');
    });
    skip(3600);
    const again = await connect(await open('bob'));
    expect(await messageWith(again, 'alice', 'read me first')).toBeDefined();
  });

  itPlain('do not come back when the server or their author repeats or changes them', async () => {
    const [alice, bob] = await friends();
    await setTimer(60, alice, bob);
    await alice.client.send('bob', 'once');
    const { id } = await messageWith(bob, 'alice', 'once');
    await bob.client.markRead('alice');
    skip(61);
    bob.client.wake();
    await eventually(async () => {
      expect(await messagesOf(bob, 'alice')).toEqual([]);
    });
    await sendRaw(alice, 'bob', { type: 'edit', id, text: 'once more', version: 1 });
    await settled(alice, bob);
    expect(await readStore('bob', 'early')).toEqual([]);
    expect(await messagesOf(bob, 'alice')).toEqual([]);
  });

  it('take their files along', async () => {
    const [alice, bob] = await friends();
    await setTimer(60, alice, bob);
    const content = new Uint8Array([1, 2, 3]);
    await alice.client.sendFile('bob', { content, name: 'a.bin', kind: 'document' }, 'file');
    const { seq } = await messageWith(bob, 'alice', 'file');
    await bob.client.openFile(seq);
    await bob.client.markRead('alice');
    await settled(alice, bob);
    skip(61);
    alice.client.wake();
    bob.client.wake();
    await eventually(async () => {
      expect([
        ...(await readStore('alice', 'files')),
        ...(await readStore('bob', 'files')),
      ]).toEqual([]);
    });
  });

  it('are neither in a backup nor in a notification', async () => {
    const [alice, bob] = await friends();
    await setTimer(60, alice, bob);
    await alice.client.send('bob', 'not to be kept');
    await messageWith(bob, 'alice', 'not to be kept');
    expect(bob.notices.at(-1)).toMatchObject({ kind: 'message', text: '' });
    await setTimer(null, bob, alice);
    await alice.client.send('bob', 'to be kept');
    await messageWith(bob, 'alice', 'to be kept');
    const { file, code } = await bob.client.makeBackup(process.env['TEST_PASSPHRASE']);
    await bob.client.deleteConversation('alice');
    await bob.client.restoreBackup(file, code);
    expect(await textsOf(bob, 'alice')).toEqual(['to be kept']);
    expect(await eventsOf(bob, 'alice')).toHaveLength(2);
  });
});

describe('the setting', () => {
  itPlain(
    'can be changed by both, and the newest one counts whatever order they arrive in',
    async () => {
      const [alice, bob] = await friends();
      await setTimer(3600, alice, bob);
      await setTimer(60, bob, alice);
      const at = Date.now();
      await sendRaw(alice, 'bob', { type: 'timer', expiresIn: 300, at: at - 60_000 });
      await settled(alice, bob);
      expect(await bob.client.timer('alice')).toBe(60);
      // A clock that is ahead, or a lie, does not win for ever.
      await sendRaw(alice, 'bob', { type: 'timer', expiresIn: 300, at: at + 1e12 });
      await eventually(async () => {
        expect(await bob.client.timer('alice')).toBe(300);
      });
      await setTimer(null, bob, alice);
      expect(await alice.client.timer('bob')).toBeNull();
    },
  );

  itPlain('only accepts times that make sense', async () => {
    const [alice, bob] = await friends();
    for (const seconds of [0, 4, 1.5, -60, 366 * 24 * 60 * 60, NaN]) {
      await expect(alice.client.setTimer('bob', seconds)).rejects.toThrow('Choose a time');
    }
    await sendRaw(alice, 'bob', { type: 'timer', expiresIn: 1, at: 5 });
    await sendRaw(alice, 'bob', { type: 'timer', expiresIn: 60, at: 'now' });
    await settled(alice, bob);
    expect(await bob.client.timer('alice')).toBeNull();
  });

  it('in groups is up to administrators, and new members are told', async () => {
    const [alice, bob, carol] = [await online('alice'), await online('bob'), await online('carol')];
    await befriend(alice, bob);
    await befriend(alice, carol);
    const chat = await alice.client.createGroup('Team', ['bob']);
    const join = async ({ client }: TestUser) => {
      await eventually(async () => {
        expect((await client.group(chat))?.status).toBe('invited');
      });
      await client.joinGroup(chat);
    };
    await join(bob);
    await settled(alice, bob);
    await alice.client.setTimer(chat, 60);
    await eventually(async () => {
      expect(await bob.client.timer(chat)).toBe(60);
    });
    await expect(bob.client.setTimer(chat, null)).rejects.toThrow('Only administrators');

    await alice.client.invite(chat, ['carol']);
    await join(carol);
    await eventually(async () => {
      expect(await carol.client.timer(chat)).toBe(60);
    });
    await carol.client.send(chat, 'hello');
    expect(await messageWith(bob, chat, 'hello')).toMatchObject({ expiresIn: 60 });
  });
});

describe('being online', () => {
  it('is only shared by contacts who both turned it on', async () => {
    const [alice, bob] = await friends();
    const ask = () => alice.client.askOnline('bob');
    await ask();
    expect(alice.sent.some((text) => text.includes('"online"'))).toBe(false);
    await alice.client.changeSettings({ showsOnline: true });
    await ask();
    await settled(alice, bob);
    // Bob has it turned off, so he neither answers nor sees anything.
    expect(bob.client.isOnline('alice')).toBe(false);
    expect(alice.client.isOnline('bob')).toBe(false);

    await bob.client.changeSettings({ showsOnline: true });
    await bob.client.askOnline('alice');
    await eventually(() => {
      expect(bob.client.isOnline('alice')).toBe(true);
      expect(alice.client.isOnline('bob')).toBe(true);
    });
    await bob.client.changeSettings({ showsOnline: false });
    expect(bob.client.isOnline('alice')).toBe(false);
  });

  it('is not told to strangers', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    for (const { client } of [alice, bob]) await client.changeSettings({ showsOnline: true });
    await bob.client.askOnline('alice');
    expect(bob.sent.some((text) => text.includes('"online"'))).toBe(false);
  });
});
