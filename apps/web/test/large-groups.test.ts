/** Groups of kind 2, with up to 50 members, beside those of kind 1. See docs/GROUP_PROTOCOL_REPORT.md. */
import { createHash, webcrypto } from 'node:crypto';
import { exportPublicKey, generateSigningKeyPair, signGroupChange } from '@e2ee-chat/crypto';
import { openDB } from 'idb';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { LARGE_GROUP_RATE_LIMITS } from '../../server/src/config.ts';
import { decodeContent } from '../src/client/content.ts';
import { fromBase64, toBase64 } from '../src/client/encoding.ts';
import {
  type Change,
  type GroupAction,
  type GroupState,
  type GroupVersion,
  makeChange,
  mergeChanges,
  openChanges,
  viewGroup,
} from '../src/client/groups.ts';
import { KeyStore, groupIdOf } from '../src/client/key-store.ts';
import {
  type TestUser,
  befriend,
  connect,
  db,
  eventually,
  messageWith,
  online,
  open,
  readStore,
  sendRaw,
  settled,
  startNetwork,
  textsOf,
} from './network.ts';

type Author = Awaited<ReturnType<typeof author>>;
async function author(username: string) {
  const pair = await generateSigningKeyPair();
  const signingKey = toBase64(await exportPublicKey(pair.publicKey));
  const keys = { identityKey: signingKey, signingKey };
  return { username, signingKey, signingPrivateKey: pair.privateKey, keys };
}

describe('the rules of both kinds', () => {
  let ann: Author;
  let ben: Author;
  let eve: Author;
  beforeAll(async () => {
    [ann, ben, eve] = await Promise.all([author('ann'), author('ben'), author('eve')]);
  });

  async function group(version: GroupVersion, ...more: [Author, GroupAction][]) {
    const changes: Change[] = [];
    let state: GroupState | null = null;
    const create = { do: 'create', name: 'G', about: '', keys: ann.keys, nonce: '' } as const;
    const actions: [Author, GroupAction][] = [
      [ann, create],
      [ann, { do: 'invite', user: 'ben', keys: ben.keys }],
      [ben, { do: 'join' }],
      ...more,
    ];
    for (const [by, action] of actions) {
      const made = await makeChange(state, by, action, version);
      if (!made) throw new Error(`Refused: ${action.do}`);
      changes.push(made.change);
      ({ state } = made);
    }
    if (!state) throw new Error('No group');
    return { changes, state };
  }
  const fill = (count: number): [Author, GroupAction][] =>
    Array.from({ length: count }, (_, i) => [
      ann,
      { do: 'invite', user: `user${String(i)}`, keys: eve.keys },
    ]);

  it.each([
    [1, 20],
    [2, 50],
  ] as const)('kind %i ends at %i members', async (version, max) => {
    const { changes, state } = await group(version, ...fill(max - 2));
    expect(state.members.size).toBe(max);
    const invite = { do: 'invite', user: 'toomany', keys: eve.keys } as const;
    expect(await makeChange(state, ann, invite)).toBeUndefined();
    // Signed anyway, by a changed app.
    const forged = await signed(ann, version, state, invite);
    expect(mergeChanges(state.id, changes, [forged]).changes).toHaveLength(changes.length);
  });

  /** What a changed app could sign. The rules have not been asked. */
  async function signed(
    by: Author,
    v: number,
    state: Pick<GroupState, 'id' | 'head' | 'number'>,
    action: GroupAction,
  ): Promise<Change> {
    const number = state.number + 1;
    const content = { v, group: state.id, number, prev: state.head, by: by.username };
    const body = JSON.stringify({ ...content, key: by.signingKey, action });
    const { signature } = await signGroupChange(by.signingPrivateKey, body);
    const [change] = await openChanges([{ body, signature: toBase64(signature) }]);
    if (!change) throw new Error('Not readable');
    return change;
  }

  it.each([1, 2] as const)('a change of the other kind does not count in kind %i', async (kind) => {
    const { changes, state } = await group(kind);
    const other = kind === 1 ? 2 : 1;
    for (const action of [
      { do: 'info', name: 'Other', about: '' },
      { do: 'invite', user: 'eve', keys: eve.keys },
      { do: 'remove', user: 'ben' },
    ] as const) {
      const change = await signed(ann, other, state, action);
      expect(mergeChanges(state.id, changes, [change]).changes).toHaveLength(changes.length);
      const right = await signed(ann, kind, state, action);
      expect(mergeChanges(state.id, changes, [right]).changes).toHaveLength(changes.length + 1);
    }
  });

  it('nobody can turn a group into one of the other kind', async () => {
    const { changes, state } = await group(1);
    const [first] = changes;
    if (!first) throw new Error('No change');
    const body = first.body.replace('"v":1', '"v":2');
    // Without the key of the creator the signature is wrong, and with it the group is another one.
    expect(await openChanges([{ body, signature: first.signature }])).toEqual([]);
    const { signature } = await signGroupChange(ann.signingPrivateKey, body);
    const again = await openChanges([{ body, signature: toBase64(signature) }]);
    expect(again).toHaveLength(1);
    expect(viewGroup(state.id, again)).toBeUndefined();
  });

  it('strangers, members and removed people cannot change a large group', async () => {
    const { changes, state } = await group(2);
    const removal = await signed(ann, 2, state, { do: 'remove', user: 'ben' });
    const known = [...changes, removal];
    const after = viewGroup(state.id, known);
    if (!after) throw new Error('No group');
    const bad = [
      await signed(eve, 2, state, { do: 'join' }),
      await signed(ben, 2, state, { do: 'remove', user: 'ann' }),
      await signed(ben, 2, state, { do: 'role', user: 'ben', isAdmin: true }),
      await signed(ben, 2, after, { do: 'join' }),
      await signed({ ...ben, username: 'ann' }, 2, state, { do: 'info', name: 'X', about: '' }),
      await signed(ann, 2, { ...state, number: 40 }, { do: 'info', name: 'Later', about: '' }),
    ];
    const { changes: kept } = mergeChanges(state.id, known, bad);
    expect(kept.map(({ hash }) => hash)).toEqual(known.map(({ hash }) => hash));
    // Ben goes on from before his removal. The branch is allowed, but he stays out.
    const old = await signed(ben, 2, state, { do: 'leave' });
    const merged = mergeChanges(state.id, known, [old]).changes;
    expect([...(viewGroup(state.id, merged)?.members.keys() ?? [])]).toEqual(['ann']);
  });

  describe('people who accept at the same moment', () => {
    const inviteAll = (...who: Author[]): [Author, GroupAction][] =>
      who.map((one) => [ann, { do: 'invite', user: one.username, keys: one.keys }]);
    const joinedIn = (id: string, changes: Change[]) =>
      [...(viewGroup(id, changes)?.members ?? [])]
        .flatMap(([name, { hasJoined }]) => (hasJoined ? [name] : []))
        .sort();

    it('all count at once in kind 2, in any order, and one of them in kind 1', async () => {
      const cat = await author('cat');
      for (const [version, expected] of [
        [1, 3],
        [2, 4],
      ] as const) {
        const { changes, state } = await group(version, ...inviteAll(cat, eve));
        const joins = [
          await signed(cat, version, state, { do: 'join' }),
          await signed(eve, version, state, { do: 'join' }),
        ];
        const one = mergeChanges(state.id, changes, joins).changes;
        const two = mergeChanges(state.id, [], [...joins].reverse().concat(changes)).changes;
        expect(joinedIn(state.id, one)).toHaveLength(expected);
        expect(joinedIn(state.id, two)).toEqual(joinedIn(state.id, one));
        expect(viewGroup(state.id, two)?.head).toBe(viewGroup(state.id, one)?.head);
      }
    });

    it('an acceptance does not undo a removal, and does not answer a later invitation', async () => {
      const { changes, state } = await group(2, ...inviteAll(eve));
      const join = await signed(eve, 2, state, { do: 'join' });
      const rename = await makeChange(state, ann, { do: 'info', name: 'A', about: '' });
      if (!rename) throw new Error('Refused');
      const removal = await makeChange(rename.state, ann, { do: 'remove', user: 'eve' });
      if (!removal) throw new Error('Refused');
      const removed = [...changes, rename.change, removal.change];
      const merge = (more: Change[]) => mergeChanges(state.id, removed, more).changes;
      expect(viewGroup(state.id, merge([join]))?.members.has('eve')).toBe(false);
      const again = { do: 'invite', user: 'eve', keys: eve.keys } as const;
      const invited = await makeChange(removal.state, ann, again);
      if (!invited) throw new Error('Refused');
      const view = viewGroup(state.id, merge([join, invited.change]));
      expect(view?.members.get('eve')?.hasJoined).toBe(false);
    });

    it('a former administrator cannot accept for someone, with keys of their own', async () => {
      const { changes, state } = await group(
        2,
        [ann, { do: 'role', user: 'ben', isAdmin: true }],
        ...inviteAll(eve),
      );
      const demotion = await signed(ann, 2, state, { do: 'role', user: 'ben', isAdmin: false });
      // Ben pretends that this was before. He removes Eve, and invites his own keys in her name.
      const fake = await author('eve');
      const side: Change[] = [];
      let at: Pick<GroupState, 'id' | 'head' | 'number'> = state;
      for (const [by, action] of [
        [ben, { do: 'remove', user: 'eve' }],
        [ben, { do: 'invite', user: 'eve', keys: fake.keys }],
        [fake, { do: 'join' }],
      ] as [Author, GroupAction][]) {
        const change = await signed(by, 2, at, action);
        side.push(change);
        at = { id: state.id, head: change.hash, number: at.number + 1 };
      }
      const merged = mergeChanges(state.id, [...changes, demotion], side).changes;
      const view = viewGroup(state.id, merged);
      expect(view?.head).toBe(demotion.hash);
      expect(view?.members.get('eve')).toMatchObject({ ...eve.keys, hasJoined: false });
      // Her own signature does count.
      const real = await signed(eve, 2, state, { do: 'join' });
      const after = viewGroup(state.id, mergeChanges(state.id, merged, [real]).changes);
      expect(after?.members.get('eve')?.hasJoined).toBe(true);
    });

    it('whoever accepted and declined at once is out', async () => {
      const { changes, state } = await group(2, ...inviteAll(eve));
      const both = [
        await signed(eve, 2, state, { do: 'join' }),
        await signed(eve, 2, state, { do: 'leave' }),
      ];
      const merged = mergeChanges(state.id, changes, both).changes;
      expect(viewGroup(state.id, merged)?.members.has('eve')).toBe(false);
    });
  });

  it('hash, ID and signature are right when other code works them out', async () => {
    const { changes, state } = await group(2);
    for (const { body, signature, hash, content } of changes) {
      const label = 'e2ee-chat/v1/hash/group-change\0';
      expect(createHash('sha256').update(label).update(body).digest('hex')).toBe(hash);
      const point = fromBase64(content.key);
      const key = await webcrypto.subtle.importKey(
        'raw',
        point,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify'],
      );
      const text = Buffer.from(`e2ee-chat/v1/signature/group-change\0${body}`);
      const how = { name: 'ECDSA', hash: 'SHA-256' };
      expect(await webcrypto.subtle.verify(how, key, fromBase64(signature), text)).toBe(true);
    }
    expect(state.id).toBe(changes[0]?.hash.slice(0, 32));
  });
});

describe('through the real server', () => {
  // More accounts than one address may make in an hour. All other limits are the real ones.
  const many = { max: 1000, windowMs: 60_000 };
  startNetwork({
    largeGroups: true,
    rateLimits: { ...LARGE_GROUP_RATE_LIMITS, register: many, login: many },
  });

  const knows = (user: TestUser, other: TestUser) =>
    eventually(async () => {
      expect((await user.client.person(other.name))?.groups).toBe(2);
    });

  it('contacts learn from each other who can take part, and the server does not', async () => {
    const [ann, ben] = [await online('ann'), await online('ben')];
    await befriend(ann, ben);
    await Promise.all([knows(ann, ben), knows(ben, ann)]);
    expect([...ann.sent, ...ben.sent].join('')).not.toContain('groups');
    // Said once is enough.
    await settled(ann, ben);
    const count = () => (db.prepare('SELECT count(*) AS n FROM seen').get() as { n: number }).n;
    const before = count();
    await ben.client.close();
    const ben2 = await connect(await open('ben'));
    await settled(ann, ben2);
    expect(count()).toBe(before);
  });

  it('an app from before cannot open the data, where it would read the list by its own rules', async () => {
    const ann = await online('ann');
    await ann.client.close();
    const BEFORE_LARGE_GROUPS = 7;
    await expect(openDB('e2ee-chat:ann', BEFORE_LARGE_GROUPS)).rejects.toThrow(
      expect.objectContaining({ name: 'VersionError' }),
    );
  });

  it('new keys of a contact take back what they said, and hear nothing before they write', async () => {
    const [ann, ben] = [await online('ann'), await online('ben')];
    await befriend(ann, ben);
    await knows(ann, ben);
    await settled(ann, ben);
    await ann.client.close();
    const store = await KeyStore.open('ann');
    const other = (await author('ben')).keys;
    const key = fromBase64(other.signingKey);
    await store.blockChangedIdentity('ben', { identityKey: key, signingKey: key });
    await store.acceptNewIdentity('ben');
    expect(await store.person('ben')).toMatchObject({ toldGroups: 0 });
    expect((await store.person('ben'))?.groups).toBeUndefined();
    await store.tellGroupsToAll();
    expect(await store.outbox()).toEqual([]);
    store.close();
  });

  it('nobody with an old app is invited, and the group is not made', async () => {
    const [ann, ben, cat] = [await online('ann'), await online('ben'), await online('cat')];
    for (const other of [ben, cat]) {
      await befriend(ann, other);
      await knows(ann, other);
    }
    // What an old app sends says nothing about groups. It also takes back an earlier claim.
    await sendRaw(ben, 'ann', { type: 'profile', name: 'Ben', about: '' });
    await eventually(async () => {
      expect((await ann.client.person('ben'))?.groups).toBeUndefined();
    });
    await expect(ann.client.createGroup('Large', ['cat', 'ben'], true)).rejects.toThrow(
      'ben needs a newer version',
    );
    expect(await readStore('ann', 'groups')).toEqual([]);
    const chat = await ann.client.createGroup('Large', ['cat'], true);
    await expect(ann.client.invite(chat, ['ben'])).rejects.toThrow('ben needs a newer version');
    // A small one is still possible with everybody.
    const small = await ann.client.createGroup('Small', ['cat', 'ben']);
    expect((await ann.client.group(small))?.maxMembers).toBe(20);
    expect((await ann.client.group(chat))?.maxMembers).toBe(50);
  });

  it('a removed member gets nothing more, also when the server holds back the removal', async () => {
    const all = [await online('ann'), await online('ben'), await online('cat')] as const;
    const [ann, ben, cat] = all;
    for (const other of [ben, cat]) {
      await befriend(ann, other);
      await knows(ann, other);
    }
    const chat = await ann.client.createGroup('Large', ['ben', 'cat'], true);
    for (const { client } of [ben, cat]) {
      await eventually(async () => {
        expect((await client.group(chat))?.status).toBe('invited');
      });
      await client.joinGroup(chat);
    }
    const joined = (user: TestUser) => async () => {
      const { members = [] } = (await user.client.group(chat)) ?? {};
      expect(members.filter(({ hasJoined }) => hasJoined)).toHaveLength(3);
    };
    for (const user of all) await eventually(joined(user));
    await settled(...all);

    // Cat does not hear of the removal.
    db.exec(`CREATE TRIGGER hold BEFORE INSERT ON messages
      WHEN NEW.sender_id = (SELECT id FROM users WHERE username = 'ann')
       AND NEW.recipient_id = (SELECT id FROM users WHERE username = 'cat')
      BEGIN SELECT RAISE(IGNORE); END`);
    await ann.client.removeMember(chat, 'ben');
    await ann.client.send(chat, 'Without Ben');
    await eventually(async () => {
      expect((await ben.client.group(chat))?.status).toBe('out');
    });
    expect(await textsOf(ben, chat)).not.toContain('Without Ben');
    // The known limit: whoever has not heard of it still writes to him. He is told by nobody.
    await cat.client.send(chat, 'Cat does not know yet');
    await messageWith(ann, chat, 'Cat does not know yet');
    // Ann hears an old head, but cannot reach Cat. Once she can, Cat stops.
    db.exec('DROP TRIGGER hold');
    const id = groupIdOf(chat) ?? '';
    const [mine] = (await readStore('ann', 'groups')) as { changes: Change[] }[];
    const changes = (mine?.changes ?? []).map(({ body, signature }) => ({ body, signature }));
    await sendRaw(ann, 'cat', { type: 'group-log', group: id, changes });
    await eventually(async () => {
      expect((await cat.client.group(chat))?.members).toHaveLength(2);
    });
    await cat.client.send(chat, 'Now I know');
    await messageWith(ann, chat, 'Now I know');
    await settled(...all);
    expect(await textsOf(ben, chat)).not.toContain('Now I know');
  });

  it('twenty-five people join at once, talk, and lose nobody', { timeout: 60_000 }, async () => {
    const names = Array.from({ length: 25 }, (_, i) => `user${String(i)}`);
    const all: TestUser[] = [];
    for (const name of names) all.push(await online(name));
    const [first, ...others] = all as [TestUser, ...TestUser[]];
    for (const other of others) {
      await befriend(first, other);
      await knows(first, other);
    }
    await expect(first.client.createGroup('Small', names.slice(1))).rejects.toThrow();
    const chat = await first.client.createGroup('Large', names.slice(1), true);
    for (const { client } of others) {
      await eventually(async () => {
        expect((await client.group(chat))?.status).toBe('invited');
      });
    }
    await Promise.all(others.map(({ client }) => client.joinGroup(chat)));
    await vi.waitFor(
      async () => {
        for (const { client } of all) {
          const { members = [] } = (await client.group(chat)) ?? {};
          expect(members.filter(({ hasJoined }) => hasJoined)).toHaveLength(25);
        }
      },
      { timeout: 40_000, interval: 200 },
    );
    await all[24]?.client.send(chat, 'From the last');
    await Promise.all(all.map((user) => messageWith(user, chat, 'From the last')));
  });
});

describe('on a server that has not switched them on', () => {
  startNetwork();

  it('no large group is made, and small ones work as before', async () => {
    const [ann, ben] = [await online('ann'), await online('ben')];
    await befriend(ann, ben);
    expect(ann.client.offersLargeGroups).toBe(false);
    await expect(ann.client.createGroup('Large', ['ben'], true)).rejects.toThrow(
      'This server does not offer large groups',
    );
    const chat = await ann.client.createGroup('Small', ['ben']);
    expect((await ann.client.group(chat))?.maxMembers).toBe(20);
  });
});

it('reads what a profile says about groups, and ignores nonsense', () => {
  const read = (groups: unknown) =>
    decodeContent(JSON.stringify({ type: 'profile', name: 'A', about: '', groups }));
  expect(read(2)).toEqual({ type: 'profile', name: 'A', about: '', groups: 2 });
  for (const wrong of ['2', 1.5, null, {}, undefined]) {
    expect(read(wrong)).toEqual({ type: 'profile', name: 'A', about: '' });
  }
});
