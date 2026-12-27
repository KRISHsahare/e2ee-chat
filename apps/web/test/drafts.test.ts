/** Unsent text, which stays in this browser. */
import { expect, it, vi } from 'vitest';
import { KeyStore } from '../src/client/key-store.ts';
import {
  type TestUser,
  befriend,
  eventually,
  online,
  open,
  readStore,
  reopen,
  settled,
  startNetwork,
} from './network.ts';
import { itPlain } from './passphrase.ts';

startNetwork();

const PASSPHRASE = 'four quiet green kettles';

const stored = ({ name, storage }: TestUser) => readStore(name, 'drafts', storage);

async function friends(): Promise<[TestUser, TestUser]> {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await befriend(alice, bob);
  await settled(alice, bob);
  return [alice, bob];
}

it('are there again after a restart, one for each chat', async () => {
  const alice = await online('alice');
  alice.client.setDraft('bob', 'Half a sen');
  alice.client.setDraft('bob', 'Half a sentence');
  alice.client.setDraft('carol', 'Something else');
  const again = await reopen(alice); // Closing saves what is not saved yet.
  expect(again.client.draft('bob')).toBe('Half a sentence');
  expect(again.client.draft('carol')).toBe('Something else');
  expect(again.client.draft('dave')).toBe('');
});

it('are saved while writing, not only at the end', async () => {
  const alice = await online('alice');
  alice.client.setDraft('bob', 'Half a sentence');
  await vi.waitFor(async () => {
    expect(await stored(alice)).toHaveLength(1);
  });
});

it('are deleted as soon as the text is empty', async () => {
  const alice = await online('alice');
  alice.client.setDraft('bob', 'Never mind');
  await alice.client.saveDrafts();
  alice.client.setDraft('bob', '');
  await alice.client.saveDrafts();
  expect(await stored(alice)).toEqual([]);
  expect((await reopen(alice)).client.draft('bob')).toBe('');
});

it('disappear with their chat, also if they were not saved yet', async () => {
  const [alice] = await friends();
  alice.client.setDraft('bob', 'To be deleted');
  await alice.client.deleteConversation('bob');
  expect(alice.client.draft('bob')).toBe('');
  await alice.client.close();
  expect(await stored(alice)).toEqual([]);
});

it('disappear with a request that is declined', async () => {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await alice.client.addContact('bob');
  await settled(alice, bob);
  bob.client.setDraft('alice', 'Who are you?');
  await bob.client.saveDrafts();
  await bob.client.declineContact('alice');
  expect(bob.client.draft('alice')).toBe('');
  expect(await stored(bob)).toEqual([]);
});

it('are never written to the disk where messages disappear', async () => {
  const [alice, bob] = await friends();
  await alice.client.setTimer('bob', 60);
  alice.client.setDraft('bob', 'Between us');
  await alice.client.saveDrafts();
  expect(await stored(alice)).toEqual([]);
  expect(alice.client.draft('bob')).toBe('Between us');

  // One that is on the disk already goes when either side starts the timer.
  await alice.client.setTimer('bob', null);
  await settled(alice, bob);
  bob.client.setDraft('alice', 'Also between us');
  await bob.client.saveDrafts();
  expect(await stored(bob)).toHaveLength(1);
  await alice.client.setTimer('bob', 60);
  await eventually(async () => {
    expect(await stored(bob)).toEqual([]);
  });
});

it('are not in a backup', async () => {
  const alice = await online('alice');
  alice.client.setDraft('bob', 'Private');
  await alice.client.saveDrafts();
  const store = vi.spyOn(KeyStore.prototype, 'exportBackup');
  await alice.client.makeBackup();
  expect(await store.mock.results[0]?.value).not.toContain('Private');
});

itPlain('are encrypted with a passphrase, and open with it', async () => {
  const alice = await online('alice');
  alice.client.setDraft('bob', 'Before the passphrase');
  await alice.client.saveDrafts();
  await alice.client.setPassphrase(PASSPHRASE);
  alice.client.setDraft('carol', 'After the passphrase');
  await alice.client.close();
  const records = await stored(alice);
  expect(records).toMatchObject([{ chat: 'bob' }, { chat: 'carol' }]);
  expect(records.every((record) => !('text' in (record as object)))).toBe(true);

  const locked = await open('alice');
  expect(locked.client.draft('bob')).toBe('');
  await locked.client.unlock(PASSPHRASE);
  expect(locked.client.draft('bob')).toBe('Before the passphrase');
  expect(locked.client.draft('carol')).toBe('After the passphrase');
});
