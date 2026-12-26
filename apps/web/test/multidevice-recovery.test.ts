/** When the first device is lost, its recovery file moves the account to a new one. */
import { deviceListHash, openRecovery, signRecovery } from '@e2ee-chat/crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Account, Contact } from '../src/client/key-store.ts';
import { Browser, addDevice, onTwoDevices, reload, within } from './devices.ts';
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
  settled,
  startNetwork,
  textsOf,
} from './network.ts';

startNetwork({ devicesPerUser: 3 });
vi.setConfig({ testTimeout: 20_000 });

const kinds = async ({ client }: TestUser) =>
  (await client.securityEvents()).map(({ kind }) => kind);

/** The app on a new device that knows nothing. */
async function newBrowser(name = 'alice'): Promise<{ browser: Browser; user: TestUser }> {
  const browser = await Browser.start(name);
  if (!browser.user) throw new Error('Not loaded');
  return { browser, user: browser.user };
}

const identityKey = (name: string) =>
  db.prepare('SELECT lower(hex(identity_key)) AS hex FROM users WHERE username = ?').get(name) as {
    hex: string;
  };

describe('an account whose first device is lost', () => {
  it('goes on with new keys, and contacts are told how it happened', async () => {
    const alice = await onTwoDevices('alice');
    const bob = await online('bob');
    await befriend(alice.first, bob);
    await alice.first.client.send('bob', 'before');
    await messageWith(bob, 'alice', 'before');
    await bob.client.markVerified('alice');
    const { code, file } = await alice.first.client.makeRecovery(process.env['TEST_PASSPHRASE']);
    expect(await kinds(alice.first)).toContain('recovery-made');
    await settled(alice.first, alice.second, bob);
    const before = (await bob.client.contact('alice'))?.safetyNumber;
    await alice.first.client.close();

    const { user } = await newBrowser();
    await user.client.recover(file, code);
    const again = await connect(user);
    expect(await kinds(again)).toContain('account-recovered');
    expect((await again.client.ownDevices()).devices).toHaveLength(1);

    await again.client.addContact('bob');
    await eventually(async () => {
      expect(await bob.client.contact('alice')).toMatchObject({
        hasNewKeys: true,
        isRecovered: true,
        isVerified: false,
        wasVerified: true,
      });
    });
    expect((await bob.client.contact('alice'))?.safetyNumber).not.toBe(before);
    // Nothing goes there before Bob has accepted the new keys.
    await expect(bob.client.send('alice', 'Is that you?')).rejects.toMatchObject({
      name: 'IdentityChangedError',
    });
    await bob.client.acceptNewKeys('alice');
    await bob.client.send('alice', 'Hello again');
    await messageWith(again, 'bob', 'Hello again');
    await again.client.send('bob', 'after');
    await messageWith(bob, 'alice', 'after');
    // The device that is still there is out, and keeps what it has.
    expect(await textsOf(alice.second, 'bob')).toEqual(['before']);
    await alice.second.client.close();
    await expect(reload(alice.browser)).rejects.toBeDefined();
  });

  it('can be linked with others again, and make a new file', async () => {
    const alice = await online('alice');
    const { code, file } = await alice.client.makeRecovery(process.env['TEST_PASSPHRASE']);
    await alice.client.close();
    const { user } = await newBrowser();
    await user.client.recover(file, code);
    await connect(user);
    const { user: second } = await addDevice(user);
    const bob = await online('bob');
    await befriend(user, bob);
    await second.client.send('bob', 'works');
    await messageWith(bob, 'alice', 'works');
    // The old file has done its work.
    const { user: other } = await newBrowser();
    await expect(other.client.recover(file, code)).rejects.toMatchObject({
      code: 'recovery_refused',
    });
    const next = await user.client.makeRecovery(process.env['TEST_PASSPHRASE']);
    const { user: third } = await newBrowser();
    await third.client.recover(next.file, next.code);
    expect(await third.client.hasAccount()).toBe(true);
  });
});

describe('a recovery that does not work changes nothing', () => {
  async function prepared() {
    const alice = await online('alice');
    const { code, file } = await alice.client.makeRecovery(process.env['TEST_PASSPHRASE']);
    return { alice, code, file, key: identityKey('alice') };
  }

  it.each(['a wrong code', 'a damaged file', 'a backup', 'the file of someone else'])(
    'with %s',
    async (kind) => {
      const { alice, code, file, key } = await prepared();
      let [usedCode, usedFile] = [code, file];
      if (kind === 'a wrong code')
        usedCode = code.replace(/^./, (one) => (one === 'A' ? 'B' : 'A'));
      if (kind === 'a damaged file') {
        usedFile = file.slice();
        usedFile[60] = (usedFile[60] ?? 0) ^ 1;
      }
      if (kind === 'a backup') {
        const backup = await alice.client.makeBackup(process.env['TEST_PASSPHRASE']);
        [usedCode, usedFile] = [backup.code, backup.file];
      }
      if (kind === 'the file of someone else') {
        const bob = await online('bob');
        const other = await bob.client.makeRecovery(process.env['TEST_PASSPHRASE']);
        [usedCode, usedFile] = [other.code, other.file];
      }
      const { user } = await newBrowser();
      await expect(user.client.recover(usedFile, usedCode)).rejects.toBeDefined();
      expect(await user.client.hasAccount()).toBe(false);
      expect(identityKey('alice')).toEqual(key);
      expect(alice.client.status).toBe('online');
    },
  );

  it('with a file that a newer one has replaced', async () => {
    const { alice, code, file, key } = await prepared();
    const next = await alice.client.makeRecovery(process.env['TEST_PASSPHRASE']);
    const { user } = await newBrowser();
    await expect(user.client.recover(file, code)).rejects.toMatchObject({
      code: 'recovery_refused',
    });
    expect(identityKey('alice')).toEqual(key);
    await user.client.recover(next.file, next.code);
    expect(identityKey('alice')).not.toEqual(key);
  });

  it.each([
    ['without the file', false],
    ['with it', true],
  ])('and goes on after the answer of the server was lost, %s', async (_, hasFile) => {
    const { alice, code, file, key } = await prepared();
    await alice.client.close();
    const { browser, user } = await newBrowser();
    browser.network = (send) => async (input, init) => {
      const response = await send(input, init);
      const isLost = init?.method === 'POST' && (input as string).endsWith('/api/recovery');
      if (isLost) throw new TypeError('Failed to fetch');
      return response;
    };
    await expect(user.client.recover(file, code)).rejects.toThrow('Failed to fetch');
    expect(identityKey('alice')).not.toEqual(key);
    browser.network = (send) => send;
    await browser.load('alice');
    // The proof is stored, so the file is not needed. Someone may still choose it again.
    await (hasFile ? browser.client.recover(file, code) : browser.client.signUp());
    await connect(browser.user as TestUser);
  });
});

it.each([
  ['that nobody announced', false],
  ['signed with a recovery file that was replaced', true],
])('keys %s are not shown as recovered', async (_, hasOldFile) => {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await befriend(alice, bob);
  const listOfAlice = () =>
    db
      .prepare(
        `SELECT body AS list, signature FROM device_lists
         WHERE user_id = (SELECT id FROM users WHERE username = 'alice') ORDER BY number DESC`,
      )
      .get() as { list: string; signature: Uint8Array };
  const stolen = await alice.client.makeRecovery(process.env['TEST_PASSPHRASE']);
  const old = listOfAlice();
  if (hasOldFile) await alice.client.makeRecovery(process.env['TEST_PASSPHRASE']);
  await alice.client.send('bob', 'before');
  await messageWith(bob, 'alice', 'before');
  await settled(alice, bob);
  await alice.client.close();
  // The server makes up an account of its own, and says that it was recovered.
  const mallory = await online('mallory');
  const { identity } = (await readStore('mallory', 'account'))[0] as Account;
  const { privateKey } = await openRecovery(stolen.code, stolen.file);
  const lastList = await deviceListHash(old.list);
  const proof = hasOldFile
    ? await signRecovery(privateKey, { username: 'alice', identity, lastList })
    : new Uint8Array(64);
  await mallory.client.close();
  db.exec(`
    CREATE TEMP TABLE ids AS SELECT (SELECT id FROM users WHERE username = 'alice') AS alice,
      (SELECT id FROM users WHERE username = 'mallory') AS mallory;
    UPDATE users SET username = 'other' WHERE id = (SELECT alice FROM ids);
    UPDATE users SET username = 'alice' WHERE id = (SELECT mallory FROM ids);
    DELETE FROM device_lists`);
  db.prepare(`INSERT INTO recoveries SELECT id, ?, ?, ? FROM users WHERE username = 'alice'`).run(
    old.list,
    old.signature,
    proof,
  );
  await bob.client.close();
  const again = await connect(await open('bob'));
  await again.client.send('alice', 'Hello?');
  await eventually(async () => {
    expect((await again.client.contact('alice'))?.hasNewKeys).toBe(true);
  });
  expect((await again.client.contact('alice'))?.isRecovered).toBe(false);
  expect((await messagesOf(again, 'alice')).at(-1)?.status).toBe('failed');
});

it('the recovery key is kept in no browser, and in no list of the server', async () => {
  const alice = await online('alice');
  const bob = await online('bob');
  await befriend(alice, bob);
  const { code, file } = await alice.client.makeRecovery(process.env['TEST_PASSPHRASE']);
  await alice.client.send('bob', 'Hello');
  await messageWith(bob, 'alice', 'Hello');
  const stored = JSON.stringify([
    await within(alice.storage, () => readStore('alice', 'account')),
    ((await readStore('bob', 'contacts')) as Contact[])[0],
    alice.sent,
  ]);
  expect(stored).not.toContain(code);
  expect(stored).not.toContain(Buffer.from(file.slice(40, 80)).toString('base64').slice(2, 30));
});
