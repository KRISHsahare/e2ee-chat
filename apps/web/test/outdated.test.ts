/** The server has a newer version of the app than this page. */
import { describe, expect, it } from 'vitest';
import { type Config, DEFAULT_CONFIG } from '../../server/src/config.ts';
import { openDatabase } from '../../server/src/database.ts';
import { APP_VERSION } from '../src/client/connection.ts';
import {
  befriend,
  connect,
  db,
  eventually,
  filesPath,
  messageWith,
  online,
  open,
  replaceServer,
  settled,
  startNetwork,
  textsOf,
} from './network.ts';

/** The same data with another server, as after an update. */
async function updateServer(config: Partial<Config>): Promise<void> {
  const copy = openDatabase(':memory:');
  copy.deserialize(db.serialize());
  await replaceServer(copy, filesPath, config);
}

const waiting = () => db.prepare('SELECT count(*) AS n FROM messages').get();

it('the server never asks for a version that does not exist', () => {
  // Otherwise every page would ask for a reload that does not help.
  expect(DEFAULT_CONFIG.oldestApp).toBeLessThanOrEqual(APP_VERSION);
});

describe('an outdated page', () => {
  startNetwork();

  it('stops trying, keeps what waits, and goes on after a reload', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    await bob.client.close();
    await alice.client.send('bob', 'before');
    await eventually(() => {
      expect(waiting()).toEqual({ n: 1 });
    });

    // The server is updated while the pages stay open.
    await updateServer({ oldestApp: APP_VERSION + 1 });
    await eventually(() => {
      expect(alice.client.status).toBe('outdated');
    });
    const outdated = await open('bob');
    outdated.client.start();
    await eventually(() => {
      expect(outdated.client.status).toBe('outdated');
    });
    await alice.client.send('bob', 'meanwhile');
    const attempts = alice.sockets.length;
    alice.client.wake();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(alice.sockets).toHaveLength(attempts);
    expect(alice.client.status).toBe('outdated');
    expect(waiting()).toEqual({ n: 1 });
    expect(await textsOf(outdated, 'alice')).not.toContain('before');
    expect((await alice.client.messages('bob')).at(-1)?.status).toBe('sending');

    // The new page. The test cannot have a newer one, so the server accepts this one again.
    await Promise.all([alice.client.close(), outdated.client.close()]);
    await updateServer({ oldestApp: APP_VERSION });
    await connect(await open('alice'));
    const again = await connect(await open('bob'));
    await messageWith(again, 'alice', 'meanwhile');
    expect(await textsOf(again, 'alice')).toEqual(['before', 'meanwhile']);
  });

  it('tells the server its version', async () => {
    const alice = await online('alice');
    expect(alice.sockets.at(-1)?.url).toMatch(new RegExp(`/ws\\?app=${String(APP_VERSION)}$`));
  });
});
