/** The rules of groups on their own, and groups through the real server. */
import { exportPublicKey, generateEcdhKeyPair, generateSigningKeyPair } from '@e2ee-chat/crypto';
import { openDB } from 'idb';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { toBase64 } from '../src/client/encoding.ts';
import {
  type Change,
  type GroupAction,
  type GroupState,
  type MemberKeys,
  MAX_MEMBERS,
  makeChange,
  mergeChanges,
  openChanges,
  viewGroup,
} from '../src/client/groups.ts';
import { groupIdOf } from '../src/client/key-store.ts';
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
  reopen,
  sendRaw,
  settled,
  textsOf,
  startNetwork,
} from './network.ts';

interface Author {
  username: string;
  signingKey: string;
  signingPrivateKey: CryptoKey;
  keys: MemberKeys;
}

async function author(username: string): Promise<Author> {
  const [identity, signing] = await Promise.all([generateEcdhKeyPair(), generateSigningKeyPair()]);
  const signingKey = toBase64(await exportPublicKey(signing.publicKey));
  const identityKey = toBase64(await exportPublicKey(identity.publicKey));
  const keys = { identityKey, signingKey };
  return { username, signingKey, signingPrivateKey: signing.privateKey, keys };
}

/** A group in the making. Each step goes on from the state it is given. */
type Made = { changes: Change[]; state: GroupState };
async function then(made: Made, by: Author, action: GroupAction): Promise<Made> {
  const next = await makeChange(made.state, by, action);
  if (!next) throw new Error(`Not allowed: ${JSON.stringify(action)}`);
  return { changes: [...made.changes, next.change], state: next.state };
}
const names = (state: GroupState | undefined) => [...(state?.members.keys() ?? [])];

describe('the rules', () => {
  let [ann, ben, cat, dan] = [] as unknown as [Author, Author, Author, Author];
  /** Ann created it. Ben is an administrator, made by Ann. Cat and Dan are members. */
  let start: Made;

  beforeAll(async () => {
    [ann, ben, cat, dan] = await Promise.all([
      author('ann'),
      author('ben'),
      author('cat'),
      author('dan'),
    ]);
    const created = await makeChange(null, ann, {
      do: 'create',
      name: 'Friends',
      about: '',
      keys: ann.keys,
      nonce: 'x',
    });
    if (!created) throw new Error('Not created');
    start = { changes: [created.change], state: created.state };
    for (const who of [ben, cat, dan]) {
      start = await then(start, ann, { do: 'invite', user: who.username, keys: who.keys });
      start = await then(start, who, { do: 'join' });
    }
    start = await then(start, ann, { do: 'role', user: 'ben', isAdmin: true });
  });

  const view = (...lists: Change[][]) => {
    const { changes } = mergeChanges(start.state.id, [], lists.flat());
    return viewGroup(start.state.id, changes);
  };

  it('allow only administrators to manage, and only downwards', async () => {
    const { state } = start;
    const all: GroupAction[] = [
      { do: 'invite', user: 'eve', keys: ann.keys },
      { do: 'remove', user: 'dan' },
      { do: 'role', user: 'cat', isAdmin: true },
      { do: 'info', name: 'New', about: '' },
      { do: 'create', name: 'New', about: '', keys: cat.keys, nonce: '' },
      { do: 'join' },
    ];
    for (const action of all) expect(await makeChange(state, cat, action)).toBeUndefined();
    expect(await makeChange(state, ben, { do: 'remove', user: 'ann' })).toBeUndefined();
    expect(
      await makeChange(state, ben, { do: 'role', user: 'ann', isAdmin: false }),
    ).toBeUndefined();
    expect(await makeChange(state, ben, { do: 'remove', user: 'cat' })).toBeDefined();
    // Someone else's name with one's own key.
    const imposter = { ...cat, username: 'ann' };
    expect(await makeChange(state, imposter, { do: 'remove', user: 'dan' })).toBeUndefined();
  });

  it('refuse changed, unsigned and malformed changes', async () => {
    const last = start.changes.at(-1);
    if (!last) throw new Error('Nothing');
    const bad = [
      { ...last, body: last.body.replace('ben', 'cat') },
      { ...last, signature: '' },
      { ...last, body: 'null' },
      { ...last, body: last.body.replace('"number":7', '"number":"7"') },
      { ...last, body: last.body.replace('}}', `},"x":"${'x'.repeat(3000)}"}`) },
    ];
    expect(await openChanges(bad)).toEqual([]);
    expect(await openChanges([last])).toMatchObject([{ hash: last.hash }]);
  });

  it('keep an administrator when the last one leaves, and a limit on members', async () => {
    let made = await then(start, ann, { do: 'leave' });
    made = await then(made, ben, { do: 'leave' });
    expect(made.state.members.get('cat')?.adminSince).not.toBeNull();
    for (let n = made.state.members.size; n < MAX_MEMBERS[1]; n++) {
      made = await then(made, cat, { do: 'invite', user: `user${String(n)}`, keys: ann.keys });
    }
    const invite = { do: 'invite', user: 'toomany', keys: ann.keys } as const;
    expect(await makeChange(made.state, cat, invite)).toBeUndefined();
  });

  it('come to the same result in any order', async () => {
    const a = await then(start, ann, { do: 'info', name: 'From Ann', about: '' });
    const a2 = await then(a, ann, { do: 'remove', user: 'dan' });
    const b = await then(start, ben, { do: 'info', name: 'From Ben', about: '' });
    const b2 = await then(b, ben, { do: 'remove', user: 'cat' });
    const all = [...new Set([...a2.changes, ...b2.changes])];
    const expected = view(all);
    expect(expected?.name).toBe('From Ann'); // She is more senior.
    // Removed in either branch is out.
    expect(names(expected)).toEqual(['ann', 'ben']);
    expect(names(expected?.chain)).toEqual(['ann', 'ben', 'cat']);

    for (let round = 0; round < 30; round++) {
      const shuffled = all
        .map((change) => ({ change, key: Math.random() }))
        .sort((x, y) => x.key - y.key)
        .map(({ change }) => change);
      const middle = Math.floor(Math.random() * all.length);
      const { id } = start.state;
      // In two parts, as they would arrive. What did not fit is asked for again, so all come twice.
      const first = mergeChanges(id, [], shuffled.slice(0, middle)).changes;
      const merged = mergeChanges(id, first, [...shuffled, ...shuffled]);
      expect(merged.hasGap).toBe(false);
      const result = viewGroup(id, merged.changes);
      expect(result?.head).toBe(expected?.head);
      expect(names(result)).toEqual(names(expected));
    }
  });

  it('do not let a removed administrator back in through an old branch', async () => {
    const removed = await then(start, ann, { do: 'remove', user: 'ben' });
    // Ben goes on from before, and makes his branch longer.
    let fork = await then(start, ben, { do: 'role', user: 'cat', isAdmin: true });
    fork = await then(fork, ben, { do: 'remove', user: 'dan' });
    fork = await then(fork, cat, { do: 'info', name: 'Taken over', about: '' });
    const result = view(removed.changes, fork.changes);
    expect(result?.name).toBe('Friends');
    // He was no longer an administrator, so his removal of Dan does not count either.
    expect(names(result)).toEqual(['ann', 'cat', 'dan']);
  });

  it('let someone return who was invited again later', async () => {
    const a = await then(start, ann, { do: 'info', name: 'A', about: '' });
    const b = await then(start, ben, { do: 'remove', user: 'cat' });
    let again = await then(a, ann, { do: 'remove', user: 'cat' });
    again = await then(again, ann, { do: 'invite', user: 'cat', keys: cat.keys });
    expect(names(view(again.changes, b.changes))).toContain('cat');
  });

  it('notice gaps, and keep nothing that is not allowed', async () => {
    const { id } = start.state;
    const withoutOne = start.changes.filter((_, index) => index !== 2);
    const { changes, hasGap } = mergeChanges(id, [], withoutOne);
    expect([changes.length, hasGap]).toEqual([2, true]);
    const eve = await author('eve');
    const own = await makeChange(null, eve, {
      do: 'create',
      name: 'Other',
      about: '',
      keys: eve.keys,
      nonce: '',
    });
    const more = mergeChanges(id, start.changes, own ? [own.change] : []);
    expect(more.changes).toHaveLength(start.changes.length);
  });
});

describe('through the real server', () => {
  startNetwork();

  async function makeGroup(...all: [TestUser, ...TestUser[]]): Promise<string> {
    const [first, ...others] = all;
    for (const other of others) await befriend(first, other);
    const chat = await first.client.createGroup(
      'Friends',
      others.map(({ name }) => name),
    );
    for (const { client } of others) {
      await eventually(async () => {
        expect(await client.group(chat)).toMatchObject({ status: 'invited', name: 'Friends' });
      });
      await client.joinGroup(chat);
    }
    await agree(chat, all);
    return chat;
  }

  /** Waits until all of them see the same members. */
  const agree = (chat: string, all: TestUser[]) =>
    eventually(async () => {
      const lists = await Promise.all(
        all.map(async ({ client }) => {
          const { name, members } = (await client.group(chat)) ?? {};
          return JSON.stringify([name, members?.map((m) => [m.username, m.hasJoined, m.isAdmin])]);
        }),
      );
      expect(new Set(lists).size).toBe(1);
      const group = await all[0]?.client.group(chat);
      expect(group?.members.every(({ hasJoined }) => hasJoined)).toBe(true);
    });

  it('members talk, react and see how far their messages got', async () => {
    const [ann, ben, cat] = [await online('ann'), await online('ben'), await online('cat')];
    const chat = await makeGroup(ann, ben, cat);
    // Ben and Cat never wrote to each other, and do not become contacts through this.
    await ben.client.send(chat, 'Hello all');
    const atCat = await messageWith(cat, chat, 'Hello all');
    expect(atCat).toMatchObject({ from: 'ben', status: 'received' });
    expect(await cat.client.person('ben')).toBeUndefined();
    await cat.client.react(chat, atCat.seq, '❤️');
    await cat.client.send(chat, 'Hi Ben', { replyTo: atCat.id });
    await messageWith(ann, chat, 'Hi Ben');
    await eventually(async () => {
      expect((await messagesOf(ann, chat))[0]?.reactions).toMatchObject({ cat: { emoji: '❤️' } });
    });
    await cat.client.markRead(chat);
    await settled(ann, ben, cat);
    expect((await messagesOf(ben, chat))[0]).toMatchObject({
      status: 'delivered', // Ann has not read it.
      deliveries: { ann: 'delivered', cat: 'read' },
    });
    await ann.client.markRead(chat);
    await settled(ann, ben, cat);
    expect((await messagesOf(ben, chat))[0]?.status).toBe('read');
    await expect(cat.client.pin(chat, atCat.seq, true)).rejects.toThrow('administrators');
    await sendRaw(cat, 'ann', { type: 'pin', id: atCat.id, isPinned: true });
    await settled(ann, ben, cat);
    expect(await ann.client.pinned(chat)).toEqual([]);
    expect([...ann.errors, ...ben.errors, ...cat.errors]).toEqual([]);
  });

  it('a removed member gets nothing more and can send nothing more', async () => {
    const [ann, ben, cat] = [await online('ann'), await online('ben'), await online('cat')];
    const chat = await makeGroup(ann, ben, cat);
    await cat.client.send(chat, 'Still here');
    await messageWith(ben, chat, 'Still here');
    await settled(ann, ben, cat);
    const group = groupIdOf(chat) ?? '';
    const [before] = (await readStore('cat', 'groups')) as { changes: Change[] }[];
    const head = before?.changes.at(-1)?.hash;

    await ann.client.removeMember(chat, 'cat');
    await eventually(async () => {
      expect((await cat.client.group(chat))?.status).toBe('out');
    });
    await ann.client.send(chat, 'Without Cat');
    await messageWith(ben, chat, 'Without Cat');
    await expect(cat.client.send(chat, 'Hello?')).rejects.toThrow('not in this group');
    // A modified app claims not to know about the removal.
    const id = 'ab'.repeat(16);
    const content = { type: 'text', text: 'Sneaking in', id, in: { group, head } };
    await sendRaw(cat, 'ben', content);
    await sendRaw(cat, 'ann', content);
    await settled(ann, ben, cat);
    expect(await textsOf(ann, chat)).toEqual(['Still here', 'Without Cat']);
    expect(await textsOf(ben, chat)).toEqual(['Still here', 'Without Cat']);
    expect(JSON.stringify(await readStore('cat', 'messages'))).not.toContain('Without Cat');
    expect(cat.notices.at(-1)).toMatchObject({ kind: 'group', from: 'ann' });
    // Now she can delete it, and it stays deleted.
    await cat.client.deleteConversation(chat);
    expect(await readStore('cat', 'groups')).toEqual([]);
  });

  it('changes made at the same moment both happen, and all agree', async () => {
    const [ann, ben, cat] = [await online('ann'), await online('ben'), await online('cat')];
    const chat = await makeGroup(ann, ben, cat);
    await ann.client.setAdmin(chat, 'ben', true);
    await agree(chat, [ann, ben, cat]);
    await settled(ann, ben, cat);
    // Neither hears from the other in time.
    await Promise.all([ann.client.close(), ben.client.close()]);
    const [ann2, ben2] = [await open('ann'), await open('ben')];
    await ann2.client.describeGroup(chat, 'Renamed', '');
    await ben2.client.setAdmin(chat, 'cat', true);
    await Promise.all([connect(ann2), connect(ben2)]);
    await agree(chat, [ann2, ben2, cat]);
    await settled(ann2, ben2, cat);
    // The change that lost is made again a little later.
    await eventually(async () => {
      const result = await cat.client.group(chat);
      expect(result?.name).toBe('Renamed');
      expect(result?.members.find(({ username }) => username === 'cat')?.isAdmin).toBe(true);
    });
    await agree(chat, [ann2, ben2, cat]);
    await cat.client.send(chat, 'We agree');
    await Promise.all([messageWith(ann2, chat, 'We agree'), messageWith(ben2, chat, 'We agree')]);
  });

  it('a change that lost is made again after a restart', async () => {
    const [ann, ben, cat] = [await online('ann'), await online('ben'), await online('cat')];
    const chat = await makeGroup(ann, ben, cat);
    await ann.client.setAdmin(chat, 'ben', true);
    await agree(chat, [ann, ben, cat]);
    await settled(ann, ben, cat);
    await ben.client.close();
    const ben2 = await open('ben');
    await ben2.client.setAdmin(chat, 'cat', true);
    await ann.client.describeGroup(chat, 'Renamed', '');
    // The longest wait, so that Ben closes the app before the change is made again.
    vi.spyOn(Math, 'random').mockReturnValue(0.999);
    await connect(ben2);
    await eventually(async () => {
      expect((await ben2.client.group(chat))?.name).toBe('Renamed');
    });
    await ben2.client.close();
    const ben3 = await connect(await open('ben'));
    await agree(chat, [ann, ben3, cat]);
    await eventually(async () => {
      const { members = [] } = (await ann.client.group(chat)) ?? {};
      expect(members.find(({ username }) => username === 'cat')?.isAdmin).toBe(true);
    });
  });

  it('everybody can join at the same moment without a storm of messages', async () => {
    const names = Array.from({ length: 12 }, (_, i) => `user${String(i)}`);
    const all: TestUser[] = [];
    for (const name of names) all.push(await online(name));
    const [first, ...others] = all as [TestUser, ...TestUser[]];
    for (const other of others) await befriend(first, other);
    const chat = await first.client.createGroup('Friends', names.slice(1));
    for (const { client } of others) {
      await eventually(async () => {
        expect((await client.group(chat))?.status).toBe('invited');
      });
    }
    await settled(...all);
    const count = () => (db.prepare('SELECT count(*) AS n FROM seen').get() as { n: number }).n;
    const before = count();
    await Promise.all(others.map(({ client }) => client.joinGroup(chat)));
    await vi.waitFor(
      async () => {
        for (const { client } of all) {
          const { members = [] } = (await client.group(chat)) ?? {};
          expect(members.filter(({ hasJoined }) => hasJoined)).toHaveLength(12);
        }
      },
      { timeout: 20_000, interval: 100 },
    );
    // One after another they would need 121. Without the wait it was more than 1,000.
    expect(count() - before).toBeLessThan(600);
  }, 40_000);

  it('messages and reactions that overtake others wait for them', async () => {
    const [ann, ben, cat] = [await online('ann'), await online('ben'), await online('cat')];
    const chat = await makeGroup(ann, ben, cat);
    const group = groupIdOf(chat) ?? '';
    await settled(ann, ben, cat);
    const [{ changes } = { changes: [] }] = (await readStore('ann', 'groups')) as {
      changes: Change[];
    }[];
    const head = viewGroup(group, changes)?.head;
    const id = 'cd'.repeat(16);
    await sendRaw(cat, 'ben', {
      type: 'reaction',
      id: `ann:${id}`,
      emoji: '👋',
      in: { group, head },
    });
    await settled(ann, ben, cat);
    await sendRaw(ann, 'ben', { type: 'text', text: 'Late', id, in: { group, head } });
    expect((await messageWith(ben, chat, 'Late')).reactions).toMatchObject({
      cat: { emoji: '👋' },
    });

    // Ben misses a change, but gets a message sent after it.
    const ben2 = await reopen(ben);
    await ann.client.describeGroup(chat, 'New name', '');
    await ann.client.send(chat, 'After the change');
    await messageWith(ben2, chat, 'After the change');
    expect((await ben2.client.group(chat))?.name).toBe('New name');
  });

  it('a member who missed a change asks for it', async () => {
    const [ann, ben, cat] = [await online('ann'), await online('ben'), await online('cat')];
    const chat = await makeGroup(ann, ben, cat);
    await settled(ann, ben, cat);
    // Ben's copy loses the last change, as if it had never arrived.
    await ben.client.close();
    const raw = await openDB('e2ee-chat:ben');
    const stored = (await raw.get('groups', groupIdOf(chat) ?? '')) as { changes: Change[] };
    const last = viewGroup(groupIdOf(chat) ?? '', stored.changes)?.head;
    await raw.put('groups', {
      ...stored,
      changes: stored.changes.filter(({ hash }) => hash !== last),
    });
    raw.close();
    const ben2 = await connect(await open('ben'));
    await ann.client.send(chat, 'Do you know?');
    await messageWith(ben2, chat, 'Do you know?');
    await agree(chat, [ann, ben2, cat]);
    expect(await readStore('ben', 'held')).toEqual([]);
  });

  it('strangers cannot invite, and blocked members do not reach each other', async () => {
    const [ann, ben, cat] = [await online('ann'), await online('ben'), await online('cat')];
    const chat = await makeGroup(ann, ben, cat);
    await expect(ben.client.invite(chat, ['ann'])).rejects.toThrow();
    await expect(ben.client.createGroup('Spam', ['cat'])).rejects.toThrow('not one of your');
    await ben.client.send(chat, 'Before');
    await messageWith(cat, chat, 'Before');
    await cat.client.setBlocked('ben', true);
    await ben.client.send(chat, 'Cat should not see this');
    await messageWith(ann, chat, 'Cat should not see this');
    await cat.client.send(chat, 'Nor Ben this');
    await messageWith(ann, chat, 'Nor Ben this');
    await settled(ann, ben, cat);
    expect(await textsOf(cat, chat)).toEqual(['Before', 'Nor Ben this']);
    expect(await textsOf(ben, chat)).toEqual(['Before', 'Cat should not see this']);
    expect((await messagesOf(ben, chat)).at(-1)?.deliveries).toEqual({
      ann: 'delivered',
      cat: 'failed',
    });
  });

  it('nothing is sent to other keys than the group knows', async () => {
    const [ann, ben] = [await online('ann'), await online('ben')];
    const chat = await makeGroup(ann, ben);
    await settled(ann, ben);
    const raw = await openDB('e2ee-chat:ann');
    const contact = (await raw.get('contacts', 'ben')) as { identity: object };
    const identity = { ...contact.identity, signingKey: new Uint8Array(65) };
    await raw.put('contacts', { ...contact, identity });
    raw.close();
    await ann.client.send(chat, 'Not for these keys');
    await eventually(async () => {
      expect((await messagesOf(ann, chat)).at(-1)).toMatchObject({
        status: 'failed',
        problem: 'identity_changed',
      });
    });
    expect(await textsOf(ben, chat)).toEqual([]);
  });

  it('an invitation can be declined, and an administrator can leave', async () => {
    const [ann, ben] = [await online('ann'), await online('ben')];
    await befriend(ann, ben);
    const chat = await ann.client.createGroup('Two', ['ben']);
    await eventually(async () => {
      expect((await ben.client.group(chat))?.status).toBe('invited');
    });
    await expect(ben.client.send(chat, 'x')).rejects.toThrow('not in this group');
    await ben.client.leaveGroup(chat);
    await eventually(async () => {
      expect((await ann.client.group(chat))?.members).toHaveLength(1);
    });
    await expect(ann.client.deleteConversation(chat)).rejects.toThrow('Leave');
    await ann.client.invite(chat, ['ben']);
    await eventually(async () => {
      expect((await ben.client.group(chat))?.status).toBe('invited');
    });
    await ben.client.joinGroup(chat);
    await agree(chat, [ann, ben]);
    await ann.client.leaveGroup(chat);
    await eventually(async () => {
      expect(await ben.client.group(chat)).toMatchObject({ isAdmin: true, status: 'joined' });
    });
  });
});
