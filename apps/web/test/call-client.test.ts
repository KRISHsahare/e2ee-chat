/** What the chat client does for calls: signals, who may call, and the line in the chat. */
import { readFileSync } from 'node:fs';
import { openBackup } from '@e2ee-chat/crypto';
import { describe, expect, it, vi } from 'vitest';
import { type CallContent, type CallSignal, cleanDescription } from '../src/client/call-content.ts';
import { KeyStore } from '../src/client/key-store.ts';
import {
  type TestUser,
  befriend,
  db,
  eventually,
  messagesOf,
  online,
  readStore,
  reopen,
  sendRaw,
  settled,
  startNetwork,
} from './network.ts';

startNetwork();

const file = new URL('samples/chrome-offer.sdp', import.meta.url);
const OFFER = cleanDescription(readFileSync(file, 'utf8')) ?? '';
const CALL = 'ab'.repeat(16);
const invite = (at = Date.now()): CallContent => ({
  type: 'call',
  call: CALL,
  do: 'invite',
  media: 'voice',
  at,
  offer: OFFER,
});

function listen(user: TestUser): CallSignal[] {
  const heard: CallSignal[] = [];
  user.client.onCall((signal) => heard.push(signal));
  return heard;
}

async function pair() {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await befriend(alice, bob);
  await settled(alice, bob);
  return { alice, bob, heard: listen(bob) };
}

describe('a call message', () => {
  it('arrives once, with the keys of both, and leaves nothing behind', async () => {
    const { alice, bob, heard } = await pair();
    await alice.client.sendCall('bob', invite());
    await eventually(() => {
      expect(heard).toHaveLength(1);
    });
    await settled(alice, bob);
    const ours = await alice.client.callIdentity('bob');
    expect(heard[0]).toMatchObject({ peer: 'alice', content: { do: 'invite', offer: OFFER } });
    // Both see the same two people, each from their own side.
    expect(heard[0]?.identity).toEqual({
      us: ours?.them,
      them: ours?.us,
      isCompared: false,
    });
    for (const user of [alice, bob]) {
      expect(JSON.stringify(await readStore(user.name, 'messages'))).not.toContain('fingerprint');
      expect(await readStore(user.name, 'outbox')).toEqual([]);
    }
    // The server got it, but not in a form that it can read.
    const seen = db.prepare('SELECT payload FROM seen').all() as { payload: Uint8Array }[];
    const text = seen.map(({ payload }) => Buffer.from(payload).toString('latin1')).join();
    for (const secret of ['fingerprint', 'candidate', 'invite', CALL]) {
      expect(text).not.toContain(secret);
      expect(alice.sent.join()).not.toContain(secret);
    }
    expect([...alice.errors, ...bob.errors]).toEqual([]);
  });

  it('that came while the app was still starting is heard as soon as it listens', async () => {
    const { alice, bob } = await pair();
    await bob.client.close();
    await alice.client.sendCall('bob', invite());
    const again = await reopen(bob);
    await settled(alice, again);
    const heard = listen(again);
    expect(heard).toMatchObject([{ peer: 'alice', content: { do: 'invite' } }]);
    expect(listen(again)).toEqual([]); // Only once.
  });

  it('is only heard from contacts, whatever another app sends', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    const heard = listen(bob);
    await expect(alice.client.sendCall('bob', invite())).rejects.toThrow('contact');
    await sendRaw(alice, 'bob', invite());
    await settled(alice, bob);
    await befriend(alice, bob);
    await bob.client.setBlocked('alice', true);
    expect(await bob.client.callIdentity('alice')).toBeUndefined();
    await bob.client.setBlocked('alice', false);
    await bob.client.removeContact('alice');
    await sendRaw(alice, 'bob', invite());
    await settled(alice, bob);
    expect(heard).toEqual([]);
    // It is not a message either, so it does not make them ask to be a contact.
    expect((await bob.client.person('alice'))?.relation).toBe('none');
  });

  it('is not possible after the keys changed, until they are accepted', async () => {
    const { alice } = await pair();
    expect(await alice.client.callIdentity('bob')).toBeDefined();
    const known = await alice.client.contact('bob');
    expect(known?.hasNewKeys).toBe(false);
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Called with its object below.
    const read = KeyStore.prototype.contact;
    vi.spyOn(KeyStore.prototype, 'contact').mockImplementation(async function (
      this: KeyStore,
      name,
    ) {
      const contact = await read.call(this, name);
      return contact && { ...contact, newIdentity: contact.identity };
    });
    expect(await alice.client.callIdentity('bob')).toBeUndefined();
    await expect(alice.client.sendCall('bob', invite())).rejects.toThrow();
  });

  it('is only heard with the keys that protected it', async () => {
    const { alice, bob, heard } = await pair();
    const stranger = await online('carol');
    await befriend(bob, stranger);
    await settled(bob, stranger);
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Called with its object below.
    const save = KeyStore.prototype.saveReceived;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Called with its object below.
    const read = KeyStore.prototype.contact;
    let isChanged = false;
    vi.spyOn(KeyStore.prototype, 'contact').mockImplementation(async function (
      this: KeyStore,
      name,
    ) {
      return read.call(this, isChanged && name === 'alice' ? 'carol' : name);
    });
    vi.spyOn(KeyStore.prototype, 'saveReceived').mockImplementation(async function (
      this: KeyStore,
      ...values
    ) {
      const effects = await save.apply(this, values);
      if (effects.call) isChanged = true; // Right after the message was read.
      return effects;
    });
    await alice.client.sendCall('bob', invite());
    await eventually(() => {
      expect(isChanged).toBe(true);
    });
    await settled(alice, bob);
    expect(heard).toEqual([]);
  });

  it('says when it was sent by the clock of the server, so a wrong clock does not matter', async () => {
    const { alice } = await pair();
    const right = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(
      () => Math.round(performance.timeOrigin + performance.now()) + 600_000,
    );
    await alice.client.userExists('bob'); // Any answer has the time in it.
    expect(Math.abs(alice.client.serverNow() - right)).toBeLessThan(5000);
  });
});

describe('the line about a call', () => {
  it('is in the chat, and a missed one counts as unread', async () => {
    const { alice, bob } = await pair();
    await bob.client.markRead('alice');
    const at = Date.now() - 60_000;
    await bob.client.recordCall('alice', {
      isOutgoing: false,
      media: 'video',
      result: 'missed',
      at,
    });
    await bob.client.recordCall('alice', {
      isOutgoing: true,
      media: 'voice',
      result: 'answered',
      seconds: 125,
      at,
    });
    const again = await reopen(bob);
    const lines = (await again.client.messages('alice', 100)).filter(
      ({ event }) => event?.kind === 'call',
    );
    expect(lines.map(({ event, sentAt }) => ({ event, sentAt }))).toEqual([
      { event: { kind: 'call', by: 'alice', media: 'video', result: 'missed' }, sentAt: at },
      {
        event: { kind: 'call', by: 'bob', media: 'voice', result: 'answered', seconds: 125 },
        sentAt: at,
      },
    ]);
    expect((await again.client.conversations())[0]?.unread).toBe(1);
    // Nobody else hears about it.
    await settled(alice, again);
    expect(await messagesOf(alice, 'bob')).toEqual([]);
  });

  it('disappears with the messages of the chat, and is not in a backup', async () => {
    const { alice, bob } = await pair();
    await alice.client.recordCall('bob', {
      isOutgoing: true,
      media: 'voice',
      result: 'unanswered',
      at: 1,
    });
    const { file: backup, code } = await alice.client.makeBackup();
    const text = new TextDecoder().decode(await openBackup(code, backup));
    expect(text).toContain('contact-accepted');
    expect(text).not.toContain('unanswered');
    await bob.client.setTimer('alice', 5);
    await bob.client.recordCall('alice', {
      isOutgoing: false,
      media: 'voice',
      result: 'declined',
      at: Date.now(),
    });
    const row = (await bob.client.messages('alice', 100)).at(-1);
    expect(row?.expiresIn).toBe(5);
    expect(row?.disappearsAt).toBeGreaterThan(Date.now());
  });
});

describe('the server', () => {
  it('says whether calls are on', async () => {
    const alice = await online('alice');
    expect(await alice.client.areCallsOn()).toBe(false);
    await expect(alice.client.relayLogin()).rejects.toMatchObject({ code: 'calls_off' });
  });
});
