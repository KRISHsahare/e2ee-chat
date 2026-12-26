/** Contacts, blocking, and everything that changes a message, through the real server. */
import { openDB } from 'idb';
import { expect, it, describe, vi } from 'vitest';
import { Api } from '../src/client/api.ts';
import { KeyStore, type ChatMessage, type Schema, UPGRADES } from '../src/client/key-store.ts';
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
  reopen,
  sendRaw,
  settled,
  textsOf,
  startNetwork,
} from './network.ts';
import { itPlain } from './passphrase.ts';

startNetwork();

describe('contacts', () => {
  it('are asked, told and accepted, and only then learn the name', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await bob.client.changeSettings({ name: 'Bob B.', about: 'Hi' });
    await alice.client.changeSettings({ name: '  Alice\u202e  A.\n' });
    await alice.client.addContact('bob');
    await eventually(async () => {
      expect(await bob.client.person('alice')).toMatchObject({
        relation: 'incoming',
        name: 'Alice A.',
      });
    });
    expect(bob.notices).toMatchObject([{ kind: 'request', from: 'alice' }]);
    await settled(alice, bob);
    expect(await alice.client.person('bob')).toMatchObject({ relation: 'requested', name: '' });

    await bob.client.addContact('alice');
    await eventually(async () => {
      expect(await alice.client.person('bob')).toMatchObject({
        relation: 'accepted',
        name: 'Bob B.',
        about: 'Hi',
      });
    });
    expect(alice.notices).toMatchObject([{ kind: 'accepted', from: 'bob' }]);
    await bob.client.changeSettings({ name: 'Bobby' });
    await eventually(async () => {
      expect((await alice.client.person('bob'))?.name).toBe('Bobby');
    });
  });

  it('are made by writing and answering too', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await alice.client.send('bob', 'Hi');
    await messageWith(bob, 'alice', 'Hi');
    expect((await alice.client.person('bob'))?.relation).toBe('requested');
    expect((await bob.client.person('alice'))?.relation).toBe('incoming');
    await bob.client.send('alice', 'Hello');
    await messageWith(alice, 'bob', 'Hello');
    expect((await alice.client.person('bob'))?.relation).toBe('accepted');
    expect((await bob.client.person('alice'))?.relation).toBe('accepted');
  });

  it('who were declined are not heard, until we write to them', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await alice.client.send('bob', 'One');
    await messageWith(bob, 'alice', 'One');
    await bob.client.declineContact('alice');
    await alice.client.send('bob', 'Two');
    await settled(alice, bob);
    expect(await bob.client.conversations()).toEqual([]);
    expect((await messagesOf(alice, 'bob')).map(({ status }) => status)).toEqual([
      'delivered',
      'sent',
    ]);
    await bob.client.send('alice', 'I changed my mind');
    await messageWith(alice, 'bob', 'I changed my mind');
    await alice.client.send('bob', 'Three');
    await messageWith(bob, 'alice', 'Three');
    expect([...alice.errors, ...bob.errors]).toEqual([]);
  });

  it('who are blocked can do nothing, in both directions, and can come back', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await alice.client.send('bob', 'Before');
    const { seq } = await messageWith(bob, 'alice', 'Before');
    await bob.client.setBlocked('alice', true);
    expect((await bob.client.person('alice'))?.isBlockPending).toBeUndefined();

    await expect(bob.client.send('alice', 'x')).rejects.toThrow('blocked');
    await expect(bob.client.react('alice', seq, '👍')).rejects.toThrow('blocked');
    await alice.client.send('bob', 'While blocked');
    await eventually(async () => {
      expect((await messagesOf(alice, 'bob')).at(-1)).toMatchObject({
        status: 'failed',
        problem: 'blocked',
      });
    });
    await alice.client.startedTyping('bob');
    expect(await textsOf(bob, 'alice')).toEqual(['Before']);
    expect(bob.client.isTyping('alice')).toBe(false);

    await bob.client.setBlocked('alice', false);
    await alice.client.send('bob', 'After');
    await messageWith(bob, 'alice', 'After');
    // The refused one left a gap that must not look like an attack.
    expect((await bob.client.contact('alice'))?.missingMessages).toBe(0);
  });

  it('can be blocked while offline, and the server learns it later', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await bob.client.close();
    const offline = await open('bob');
    await offline.client.setBlocked('alice', true);
    const blocks = () => db.prepare('SELECT count(*) AS n FROM blocks').get();
    expect(blocks()).toEqual({ n: 0 });
    await connect(offline);
    await eventually(() => {
      expect(blocks()).toEqual({ n: 1 });
    });
  });

  it('are blocked on the server after a short failure, without a new connection', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    const setBlocked = vi.spyOn(Api.prototype, 'setBlocked').mockRejectedValueOnce(new TypeError());
    await bob.client.setBlocked('alice', true);
    expect((await bob.client.person('alice'))?.isBlockPending).toBe(true);
    bob.errors.length = 0;
    bob.client.wake(); // The browser says that the network is back.
    await eventually(async () => {
      expect((await bob.client.person('alice'))?.isBlockPending).toBeUndefined();
    });
    expect(db.prepare('SELECT count(*) AS n FROM blocks').get()).toEqual({ n: 1 });
    expect(bob.client.status).toBe('online');
    setBlocked.mockRestore();
  });
});

describe('messages', () => {
  it('can be answered, edited, pinned, reacted to, forwarded and deleted', async () => {
    const [alice, bob, carol] = [await online('alice'), await online('bob'), await online('carol')];
    await befriend(alice, bob);
    await befriend(bob, carol);
    await alice.client.send('bob', 'Lunch at one?');
    const question = await messageWith(bob, 'alice', 'Lunch at one?');
    await bob.client.send('alice', 'Yes', { replyTo: question.id });
    const answer = await messageWith(alice, 'bob', 'Yes');
    const shown = (await messagesOf(alice, 'bob')).find(({ seq }) => seq === answer.seq);
    expect(shown?.quote).toMatchObject({ author: 'alice', text: 'Lunch at one?' });

    await bob.client.react('alice', question.seq, '👍');
    await bob.client.pin('alice', question.seq, true);
    const ours = await messageWith(alice, 'bob', 'Lunch at one?');
    await eventually(async () => {
      expect(await alice.client.pinned('bob')).toMatchObject([
        { text: 'Lunch at one?', reactions: { bob: { emoji: '👍' } } },
      ]);
    });
    await alice.client.editMessage('bob', ours.seq, 'Lunch at two?');
    await alice.client.editMessage('bob', ours.seq, 'Lunch at three?');
    expect(await messageWith(bob, 'alice', 'Lunch at three?')).toMatchObject({ version: 2 });

    await bob.client.send('carol', 'Lunch at three?', { isForwarded: true });
    const forwarded = await messageWith(carol, 'bob', 'Lunch at three?');
    expect(forwarded.isForwarded).toBe(true);
    // Carol does not learn who wrote it.
    expect(JSON.stringify(await readStore('carol', 'messages'))).not.toContain('alice');

    await alice.client.deleteForAll('bob', ours.seq);
    await eventually(async () => {
      expect((await messagesOf(bob, 'alice'))[0]).toMatchObject({ isDeleted: true, text: '' });
    });
    expect(JSON.stringify(await readStore('bob', 'messages'))).not.toContain('three?","sentAt');
    expect([...alice.errors, ...bob.errors, ...carol.errors]).toEqual([]);
  });

  itPlain('can only be changed by their author, and never brought back', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await alice.client.send('bob', 'Mine');
    const { id, seq } = await messageWith(bob, 'alice', 'Mine');
    await settled(alice, bob);
    // Bob's own app refuses, and Alice's does too if he changed his.
    await bob.client.editMessage('alice', seq, 'Forged');
    await sendRaw(bob, 'alice', { type: 'edit', id, text: 'Forged', version: 9 });
    await sendRaw(bob, 'alice', { type: 'delete', id });
    await sendRaw(bob, 'alice', { type: 'reaction', id, emoji: 'not an emoji' });
    await sendRaw(bob, 'alice', { type: 'edit', id, version: '1' });
    await settled(alice, bob);
    const [mine] = await messagesOf(alice, 'bob');
    expect(mine).toMatchObject({ text: 'Mine' });
    expect(mine?.isDeleted ?? mine?.reactions ?? mine?.version).toBeUndefined();

    const ours = await messageWith(alice, 'bob', 'Mine');
    await alice.client.deleteForAll('bob', ours.seq);
    await sendRaw(alice, 'bob', { type: 'edit', id, text: 'Back', version: 5 });
    await settled(alice, bob);
    expect((await messagesOf(bob, 'alice'))[0]).toMatchObject({ isDeleted: true, text: '' });
  });

  itPlain('take changes that arrive in the wrong order or twice', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await alice.client.send('bob', 'First');
    const { id } = await messageWith(bob, 'alice', 'First');
    await sendRaw(alice, 'bob', { type: 'edit', id, text: 'Third', version: 2 });
    await sendRaw(alice, 'bob', { type: 'edit', id, text: 'Second', version: 1 });
    await sendRaw(alice, 'bob', { type: 'edit', id, text: 'Third again', version: 2 });
    await settled(alice, bob);
    expect(await textsOf(bob, 'alice')).toEqual(['Third']);

    // The server repeats everything it saw.
    db.exec(`INSERT INTO messages (id, sender_id, recipient_id, payload, queued_at)
      SELECT lower(hex(randomblob(4))) || '-0000-4000-8000-' || lower(hex(randomblob(6))),
             sender, recipient, payload, ${String(Date.now())} FROM seen`);
    const before = JSON.stringify(await readStore('bob', 'messages'));
    await settled(await reopen(alice), await reopen(bob));
    expect(JSON.stringify(await readStore('bob', 'messages'))).toBe(before);
  });

  it('show when they were read, but only to contacts and if allowed', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    const status = async () => (await messagesOf(alice, 'bob')).map((message) => message.status);
    await alice.client.send('bob', 'One');
    await messageWith(bob, 'alice', 'One');
    await bob.client.markRead('alice');
    await settled(alice, bob);
    expect(await status()).toEqual(['delivered']); // Bob has not accepted.

    await alice.client.send('bob', 'Two');
    await messageWith(bob, 'alice', 'Two');
    await bob.client.addContact('alice');
    await settled(alice, bob);
    // Now she learns what he had read before, and still not what he has not.
    expect(await status()).toEqual(['read', 'delivered']);
    await bob.client.markRead('alice');
    await settled(alice, bob);
    expect(await status()).toEqual(['read', 'read']);

    await bob.client.changeSettings({ sendsRead: false });
    await alice.client.send('bob', 'Three');
    await messageWith(bob, 'alice', 'Three');
    await bob.client.markRead('alice');
    await settled(alice, bob);
    expect(await status()).toEqual(['read', 'read', 'delivered']);
  });

  it('announce typing only between contacts, and only if allowed', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    const typed = () => alice.sent.filter((data) => data.includes('"typing"'));
    await alice.client.startedTyping('bob');
    expect(typed()).toEqual([]);
    await befriend(alice, bob);
    await alice.client.changeSettings({ sendsTyping: false });
    await alice.client.startedTyping('bob');
    expect(typed()).toEqual([]);
    await alice.client.changeSettings({ sendsTyping: true });
    await alice.client.send('bob', 'x'); // Starts the interval again.
    await messageWith(bob, 'alice', 'x');
    await alice.client.startedTyping('bob');
    await alice.client.startedTyping('bob');
    expect(typed()).toEqual(['{"type":"typing","to":"bob"}']);
    await eventually(() => {
      expect(bob.client.isTyping('alice')).toBe(true);
    });
    await alice.client.send('bob', 'Done');
    await messageWith(bob, 'alice', 'Done');
    await eventually(() => {
      expect(bob.client.isTyping('alice')).toBe(false);
    });
  });
});

it('chats can be archived, muted and searched on this device', async () => {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await befriend(alice, bob);
  bob.notices.length = 0;
  const conversation = async () => (await bob.client.conversations())[0];
  await bob.client.setArchived('alice', true);
  await bob.client.mute('alice', Number.MAX_SAFE_INTEGER);
  await alice.client.send('bob', 'Muted News');
  await messageWith(bob, 'alice', 'Muted News');
  expect(await conversation()).toMatchObject({ isArchived: true });
  expect(bob.notices).toEqual([]);

  await bob.client.mute('alice', 0);
  await alice.client.send('bob', 'Loud news');
  await messageWith(bob, 'alice', 'Loud news');
  expect((await conversation())?.isArchived).toBeUndefined();
  await eventually(() => {
    expect(bob.notices).toMatchObject([{ kind: 'message', chat: 'alice', text: 'Loud news' }]);
  });

  await settled(alice, bob);
  bob.sent.length = 0;
  expect((await bob.client.search('NEWS')).map(({ text }) => text)).toEqual([
    'Loud news',
    'Muted News',
  ]);
  expect(bob.sent).toEqual([]);
});

it('the server never sees any of the new content', async () => {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await alice.client.changeSettings({ name: 'Secretname', about: 'Secretabout' });
  await befriend(alice, bob);
  await alice.client.send('bob', 'Secrettext');
  const { seq, id } = await messageWith(bob, 'alice', 'Secrettext');
  await bob.client.send('alice', 'Secretreply', { replyTo: id });
  await bob.client.react('alice', seq, '🎉');
  await bob.client.markRead('alice');
  await alice.client.editMessage(
    'bob',
    (await messageWith(alice, 'bob', 'Secrettext')).seq,
    'Secretedit',
  );
  await messageWith(bob, 'alice', 'Secretedit');
  const chat = await alice.client.createGroup('Secretgroup', ['bob']);
  await alice.client.send(chat, 'Secretgrouptext');
  await settled(alice, bob);

  const payloads = db.prepare('SELECT payload FROM seen').all() as { payload: Uint8Array }[];
  expect(payloads.length).toBeGreaterThan(10);
  const seen = [
    ...payloads.map(({ payload }) => Buffer.from(payload).toString('utf8')),
    // In base64 a text can start at any of three positions, so decode instead of searching.
    ...[...alice.sent, ...bob.sent].flatMap((data) => {
      const { payload } = (/^{"type"/.test(data) ? JSON.parse(data) : {}) as { payload?: string };
      return [data, Buffer.from(payload ?? '', 'base64').toString('utf8')];
    }),
  ].join('\n');
  expect(seen).not.toMatch(/Secret|🎉|"reaction"|"edit"|"group|"profile"|"read"/);
});

it('data from the version before becomes contacts, with everything still there', async () => {
  const added = UPGRADES.splice(2);
  const name = 'e2ee-chat:olduser';
  try {
    // As version 2 wrote it. Only what the upgrade reads or could lose.
    const old = await openDB<Schema>(name, 2, {
      upgrade(db, _old, _new, tx) {
        void (async () => {
          for (const step of UPGRADES) await step(db, tx);
        })();
      },
    });
    const row = { id: 'aa', status: 'received', sentAt: 1, problem: null };
    const seq = await old.add('messages', {
      ...row,
      peer: 'friend',
      text: 'Old message',
    } as ChatMessage);
    await old.put('conversations', { peer: 'friend', unread: 1, lastSeq: seq });
    old.close();
  } finally {
    UPGRADES.push(...added);
  }
  const store = await KeyStore.open('olduser');
  try {
    expect(await store.conversations()).toMatchObject([
      { peer: 'friend', unread: 1, person: { relation: 'accepted', isBlocked: false } },
    ]);
    expect(await store.messages('friend', 10)).toMatchObject([{ text: 'Old message' }]);
    expect((await store.settings()).sendsRead).toBe(true);
    await store.markRead('friend');
    expect(await store.outbox()).toMatchObject([{ content: { type: 'read', ids: ['aa'] } }]);
  } finally {
    store.close();
    await KeyStore.delete('olduser');
  }
});

describe('messages that nobody collected', () => {
  it('are marked once the server has deleted them, and can be sent again', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await bob.client.close();
    await alice.client.send('bob', 'Are you there?');
    await eventually(async () => {
      expect(await messagesOf(alice, 'bob')).toMatchObject([{ status: 'sent' }]);
    });
    expect((await messagesOf(alice, 'bob'))[0]?.isUndelivered).toBeUndefined();

    const now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now + 30 * 24 * 60 * 60_000 + 60_000);
    const [lost] = await messagesOf(alice, 'bob');
    expect(lost).toMatchObject({ status: 'sent', isUndelivered: true });
    expect((await alice.client.conversations())[0]?.lastMessage.isUndelivered).toBe(true);
    vi.mocked(Date.now).mockRestore();

    // Not before that time.
    await alice.client.sendAgain('bob', lost?.seq ?? 0);
    expect((await messagesOf(alice, 'bob')).map(({ seq }) => seq)).toEqual([lost?.seq]);
  });

  it('lose the mark if the confirmation still comes', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await bob.client.close();
    await alice.client.send('bob', 'Hi');
    await eventually(async () => {
      expect(await messagesOf(alice, 'bob')).toMatchObject([{ status: 'sent' }]);
    });
    await connect(await open('bob'));
    await eventually(async () => {
      expect(await messagesOf(alice, 'bob')).toMatchObject([{ status: 'delivered' }]);
    });
    const now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now + 31 * 24 * 60 * 60_000);
    expect((await messagesOf(alice, 'bob'))[0]?.isUndelivered).toBeUndefined();
  });
});
