/**
 * The real app from before linked devices, on the new server and with new contacts. It needs that
 * version in a folder of its own, so it does not run with the other tests. See docs/TESTING.md.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import NodeWebSocket from 'ws';
import type { ChatClient } from '../src/client/chat-client.ts';
import { KeyStore } from '../src/client/key-store.ts';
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
  readStore,
  sendRaw,
  serverUrl,
  settled,
  startNetwork,
  textsOf,
} from './network.ts';

const folder = process.env['OLD_APP'];
if (!folder) throw new Error('Set OLD_APP to the folder "client" of the old version');
const { ChatClient: OldClient } = (await import(/* @vite-ignore */ `${folder}/chat-client.ts`)) as {
  ChatClient: typeof ChatClient;
};
const ORIGIN = 'http://localhost:5173';
vi.setConfig({ testTimeout: 30_000 });

const oldUsers: TestUser[] = [];
afterEach(async () => {
  for (const { name, client } of oldUsers.splice(0)) {
    await client.close();
    await KeyStore.delete(name);
  }
});

async function openOld(name: string): Promise<TestUser> {
  let cookie = '';
  const user = {
    name,
    storage: globalThis.indexedDB,
    errors: [] as Error[],
    notices: [],
    sent: [],
  };
  const sockets: NodeWebSocket[] = [];
  const client = await OldClient.open({
    username: name,
    serverUrl,
    reconnectDelayMs: 20,
    prekeys: { full: 5, low: 2 },
    onError: (error) => user.errors.push(error),
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set('Origin', ORIGIN);
      headers.set('Cookie', cookie);
      const response = await fetch(input, { ...init, headers });
      cookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? cookie;
      return response;
    },
    createSocket: (url) => {
      const socket = new NodeWebSocket(url, { headers: { Origin: ORIGIN, Cookie: cookie } });
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
  });
  const opened = { ...user, sockets, client } as unknown as TestUser;
  oldUsers.push(opened);
  return opened;
}

async function onlineOld(name: string): Promise<TestUser> {
  const user = await openOld(name);
  await user.client.signUp();
  return connect(user);
}

async function update(user: TestUser): Promise<TestUser> {
  await user.client.close();
  return connect(await open(user.name));
}

describe.each([1, 3])('the old app on a new server that allows %i devices', (devicesPerUser) => {
  startNetwork({ devicesPerUser, largeGroups: true });

  it('chats with another old app', async () => {
    const [alice, bob] = [await onlineOld('alice'), await onlineOld('bob')];
    await befriend(alice, bob);
    await alice.client.send('bob', 'old to old');
    await messageWith(bob, 'alice', 'old to old');
    expect([...alice.errors, ...bob.errors]).toEqual([]);
  });

  it('chats with a new app, also in a group, and nothing is lost', async () => {
    const [alice, bob] = [await online('alice'), await onlineOld('bob')];
    await befriend(alice, bob);
    for (const text of ['1', '2', '3']) {
      await alice.client.send('bob', `new ${text}`);
      await messageWith(bob, 'alice', `new ${text}`);
      await bob.client.send('alice', `old ${text}`);
      await messageWith(alice, 'bob', `old ${text}`);
    }
    const chat = await alice.client.createGroup('Mixed', ['bob']);
    await eventually(async () => {
      expect((await bob.client.group(chat))?.status).toBe('invited');
    });
    await bob.client.joinGroup(chat);
    await eventually(async () => {
      expect((await alice.client.group(chat))?.members.every((one) => one.hasJoined)).toBe(true);
    });
    await alice.client.send(chat, 'group, new');
    await messageWith(bob, chat, 'group, new');
    await bob.client.send(chat, 'group, old');
    await messageWith(alice, chat, 'group, old');
    expect((await bob.client.contact('alice'))?.safetyNumber).toBe(
      (await alice.client.contact('bob'))?.safetyNumber,
    );
    expect([...alice.errors, ...bob.errors]).toEqual([]);
  });

  it('is not invited to a large group, and shows nothing of one it hears about', async () => {
    const [alice, bob, carol] = [
      await online('alice'),
      await onlineOld('bob'),
      await online('carol'),
    ];
    await befriend(alice, bob);
    await befriend(alice, carol);
    await eventually(async () => {
      expect((await alice.client.person('carol'))?.groups).toBe(2);
    });
    await expect(alice.client.createGroup('Large', ['carol', 'bob'], true)).rejects.toThrow(
      'bob needs a newer version',
    );
    const chat = await alice.client.createGroup('Large', ['carol'], true);
    await expect(alice.client.invite(chat, ['bob'])).rejects.toThrow('bob needs a newer version');
    // A changed app sends it the list anyway.
    const [group] = (await readStore('alice', 'groups')) as {
      id: string;
      changes: { body: string; signature: string }[];
    }[];
    if (!group) throw new Error('No group');
    const changes = group.changes.map(({ body, signature }) => ({ body, signature }));
    await sendRaw(alice, 'bob', { type: 'group-log', group: group.id, changes });
    await alice.client.send('bob', 'still here');
    await messageWith(bob, 'alice', 'still here');
    expect(await bob.client.group(chat)).toBeUndefined();
    expect(bob.errors).toEqual([]);

    // After the update it says that it understands them, and can be invited.
    const bob2 = await update(bob);
    await eventually(async () => {
      expect((await alice.client.person('bob'))?.groups).toBe(2);
    });
    await alice.client.invite(chat, ['bob']);
    await eventually(async () => {
      expect((await bob2.client.group(chat))?.status).toBe('invited');
    });
  });

  it('is updated with messages waiting in both directions', async () => {
    const [alice, bob] = [await onlineOld('alice'), await onlineOld('bob')];
    await befriend(alice, bob);
    await alice.client.send('bob', 'seen');
    await messageWith(bob, 'alice', 'seen');
    await alice.client.markVerified('bob');
    const number = (await alice.client.contact('bob'))?.safetyNumber;
    await settled(alice, bob);
    await alice.client.close();
    await bob.client.send('alice', 'queued on the server');
    await eventually(async () => {
      expect((await messageWith(bob, 'alice', 'queued on the server')).status).toBe('sent');
    });
    // Written without a connection, so it waits in the browser.
    const offline = await openOld('alice');
    await offline.client.send('bob', 'queued in the browser');
    const alice2 = await update(offline);
    await messageWith(alice2, 'bob', 'queued on the server');
    await messageWith(bob, 'alice', 'queued in the browser');
    expect(await alice2.client.contact('bob')).toMatchObject({
      safetyNumber: number,
      isVerified: true,
      hasNewKeys: false,
      missingMessages: 0,
    });
    const bob2 = await update(bob);
    await bob2.client.send('alice', 'both are new');
    await messageWith(alice2, 'bob', 'both are new');
    await alice2.client.send('bob', 'and back');
    await messageWith(bob2, 'alice', 'and back');
    expect((await textsOf(alice2, 'bob')).sort()).toEqual(
      ['seen', 'queued on the server', 'queued in the browser', 'both are new', 'and back'].sort(),
    );
    expect((await bob2.client.contact('alice'))?.safetyNumber).toBe(number);
    expect([...alice2.errors, ...bob2.errors]).toEqual([]);
    expect(db.prepare('SELECT count(*) AS n FROM messages').get()).toEqual({ n: 0 });
  });
});

describe('the old app and an account with two devices', () => {
  startNetwork({ devicesPerUser: 3 });

  it('reaches both, and is told once what happened to its message', async () => {
    const alice = await onTwoDevices('alice');
    const bob = await onlineOld('bob');
    await befriend(alice.first, bob);
    await bob.client.send('alice', 'from the old app');
    for (const user of [alice.first, alice.second]) {
      await messageWith(user, 'bob', 'from the old app');
    }
    await alice.first.client.send('bob', 'answer');
    await messageWith(bob, 'alice', 'answer');
    await messageWith(alice.second, 'bob', 'answer');
    await alice.second.client.send('bob', 'not possible yet');
    await eventually(async () => {
      expect((await messageWith(alice.second, 'bob', 'not possible yet')).problem).toBe('old_app');
    });
    await settled(alice.first, bob);
    const bob2 = await update(bob);
    await bob2.client.send('alice', 'updated');
    await messageWith(alice.second, 'bob', 'updated');
    await alice.second.client.send('bob', 'possible now');
    await messageWith(bob2, 'alice', 'possible now');
    expect(await messagesOf(bob2, 'alice')).toHaveLength(4);
    expect(bob.errors).toEqual([]);
  });
});
