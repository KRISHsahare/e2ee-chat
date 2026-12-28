/** What the app tells the server for pushes: a label for news, and nothing for anything else. */
import { describe, expect, it } from 'vitest';
import { pushKindsOf } from '../src/client/push-kinds.ts';
import { DEFAULT_SETTINGS } from '../src/client/schema.ts';
import {
  type TestUser,
  befriend,
  db,
  eventually,
  messageWith,
  online,
  pushes,
  reopen,
  settled,
  startNetwork,
} from './network.ts';

const ADDRESS = 'https://fcm.googleapis.com/fcm/send/bob';
const ALL = ['message', 'group', 'contact', 'call', 'security'] as const;

/** The labels that left this client, in order. Undefined for everything without one. */
const labels = ({ sent }: TestUser) =>
  sent
    .filter((text) => text.startsWith('{"type":"send"'))
    .map((text) => (JSON.parse(text) as { about?: string }).about);
const news = (user: TestUser) => labels(user).filter((label) => label !== undefined);

describe('on a server with pushes', () => {
  startNetwork({ push: { contact: 'https://chat.example' } });

  it('labels news, and nothing else', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    expect(news(alice)).toEqual(['contact']);
    expect(news(bob)).toEqual(['contact']);

    await alice.client.send('bob', 'hello');
    const { seq } = await messageWith(bob, 'alice', 'hello');
    expect(news(alice)).toEqual(['contact', 'message']);

    // None of this is worth waking anybody, and the receipts are on their way too.
    const before = labels(alice).length + labels(bob).length;
    await bob.client.react('alice', seq, '👍');
    const own = (await alice.client.messages('bob')).at(-1)?.seq ?? 0;
    await alice.client.editMessage('bob', own, 'hello again');
    await messageWith(bob, 'alice', 'hello again');
    await bob.client.markRead('alice');
    await settled(alice, bob);
    expect(labels(alice).length + labels(bob).length).toBeGreaterThan(before + 2);
    expect(news(alice)).toEqual(['contact', 'message']);
    expect(news(bob)).toEqual(['contact']);
  });

  it('labels calls only when they start', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    const call = 'a'.repeat(32);
    const at = Date.now();
    await alice.client.sendCall('bob', {
      type: 'call',
      call,
      do: 'invite',
      media: 'voice',
      at,
      offer: 'x',
    });
    await alice.client.sendCall('bob', { type: 'call', call, do: 'end', reason: 'cancelled' });
    await settled(alice, bob);
    expect(news(alice)).toEqual(['contact', 'call']);
  });

  it('labels an invitation for the one who is invited, and messages in the group', async () => {
    const [alice, bob, carol] = [await online('alice'), await online('bob'), await online('carol')];
    await befriend(alice, bob);
    await befriend(alice, carol);
    await settled(alice, bob, carol);
    const chat = await alice.client.createGroup('Friends', ['bob']);
    await eventually(async () => {
      expect((await bob.client.group(chat))?.status).toBe('invited');
    });
    await settled(alice, bob, carol);
    expect(news(alice)).toEqual(['contact', 'contact', 'group']);
    await bob.client.joinGroup(chat);
    await settled(alice, bob, carol);
    await alice.client.invite(chat, ['carol']);
    await settled(alice, bob, carol);
    // Bob hears of it as well, but that is no news for him.
    expect(news(alice)).toEqual(['contact', 'contact', 'group', 'group']);
    await alice.client.send(chat, 'hi all');
    await settled(alice, bob, carol);
    expect(news(alice).filter((label) => label === 'message')).toEqual([]);
    expect(news(alice).length).toBeGreaterThan(4);
  });

  it('wakes a closed app, which then gets the message with its own login and keys', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    await bob.client.savePush(ADDRESS, ['message']);
    expect(pushes).toEqual([]);
    await bob.client.close();
    await alice.client.send('bob', 'are you there?');
    await eventually(() => {
      expect(pushes).toEqual([ADDRESS]);
    });
    // A push is no proof of anything.
    const sent = async () => (await alice.client.messages('bob')).at(-1)?.status;
    expect(await sent()).toBe('sent');
    const back = await reopen(bob);
    await messageWith(back, 'alice', 'are you there?');
    await eventually(async () => {
      expect(await sent()).toBe('delivered');
    });
  });

  it('puts its own address back after ending another login', async () => {
    const bob = await online('bob');
    await bob.client.savePush(ADDRESS, ['message']);
    // Another login of the same device, as with a stolen key, which registers another address.
    db.exec(`UPDATE push_subscriptions SET address = 'https://web.push.apple.com/eve';
      INSERT INTO sessions (token_hash, id, user_id, device_id, created_at, last_used_at, expires_at)
      SELECT x'00', '00000000-0000-4000-8000-000000000000', user_id, device_id, created_at,
        last_used_at, expires_at FROM sessions`);
    await bob.client.endLogin();
    expect(db.prepare('SELECT address FROM push_subscriptions').all()).toEqual([
      { address: ADDRESS },
    ]);
  });

  it('has no address any more after logging out', async () => {
    const bob = await online('bob');
    await bob.client.savePush(ADDRESS, ['message']);
    await bob.client.logOut();
    expect(db.prepare('SELECT * FROM push_subscriptions').all()).toEqual([]);
  });
});

describe('on a server without pushes', () => {
  startNetwork();

  it('sends no label at all', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    expect(alice.client.pushKey).toBeNull();
    await befriend(alice, bob);
    await alice.client.send('bob', 'hello');
    await messageWith(bob, 'alice', 'hello');
    await settled(alice, bob);
    expect(alice.sent.concat(bob.sent).filter((text) => text.includes('"about"'))).toEqual([]);
  });
});

describe('the settings', () => {
  it('want every kind until one is switched off', () => {
    expect(pushKindsOf(DEFAULT_SETTINGS)).toEqual(ALL);
    const names = {
      notifiesMessages: 'message',
      notifiesGroups: 'group',
      notifiesRequests: 'contact',
      pushesCalls: 'call',
      pushesSecurity: 'security',
    };
    for (const [name, kind] of Object.entries(names)) {
      const kinds = pushKindsOf({ ...DEFAULT_SETTINGS, [name]: false });
      expect(kinds).toEqual(ALL.filter((one) => one !== kind));
    }
  });

  it('have pushes off', () => {
    expect(DEFAULT_SETTINGS.pushSince).toBe(0);
  });
});
