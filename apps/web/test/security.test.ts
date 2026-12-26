/** The security features of phase 3, mostly from the side of someone who attacks them. */
import { exportPublicKey, generateEcdhKeyPair, sign } from '@e2ee-chat/crypto';
import { type IDBPDatabase, openDB } from 'idb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseBackup } from '../src/client/backup.ts';
import { fromBase64, toBase64 } from '../src/client/encoding.ts';
import type { Account, ChatMessage, Contact, Session } from '../src/client/key-store.ts';
import { KeyStore, UPGRADES, isImportant } from '../src/client/key-store.ts';
import {
  ORIGIN,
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
  serverUrl,
  settled,
  startNetwork,
  textsOf,
} from './network.ts';

const DAY = 24 * 60 * 60_000;
const PASSPHRASE = 'four quiet green kettles';
/** The tests that turn the passphrase on themselves cannot run with it on already. */
const isPlain = process.env['TEST_PASSPHRASE'] === undefined;

startNetwork();
// Some need many connections, one after the other.
vi.setConfig({ testTimeout: 20_000 });
afterEach(() => {
  vi.useRealTimers();
});

/** Moves the clocks of both the clients and the server. */
function later(milliseconds: number): void {
  const now = Date.now();
  vi.useFakeTimers({ toFake: ['Date'], now: now + milliseconds });
}

async function raw<T>(name: string, work: (store: IDBPDatabase) => Promise<T>): Promise<T> {
  const store = await openDB(`e2ee-chat:${name}`);
  try {
    return await work(store);
  } finally {
    store.close();
  }
}

const kindsOf = async ({ client }: TestUser) =>
  (await client.securityEvents()).map(({ kind }) => kind);
const accountOf = async (name: string) => (await readStore(name, 'account'))[0] as Account;
const sessionsOf = async (name: string) => (await readStore(name, 'sessions')) as Session[];

async function chat(): Promise<[TestUser, TestUser]> {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await befriend(alice, bob);
  await settled(alice, bob);
  return [alice, bob];
}

/** The server delivers a message again, as it once was. */
function replay(rowid: number): void {
  db.prepare(
    `INSERT INTO messages (id, sender_id, recipient_id, payload, queued_at)
     SELECT ?, sender, recipient, payload, ? FROM seen WHERE rowid = ?`,
  ).run(crypto.randomUUID(), Date.now(), rowid);
}

describe.runIf(isPlain)('encrypted storage', () => {
  it('leaves nothing readable, and opens again only with the passphrase', async () => {
    const [alice, bob] = await chat();
    await alice.client.changeSettings({ name: 'Alicia Private', about: 'My diary' });
    await alice.client.send('bob', 'Meet me at the lighthouse');
    await alice.client.createGroup('Secret garden', ['bob']);
    await settled(alice, bob);
    // Goes on while the records are being encrypted.
    await Promise.all([
      alice.client.setPassphrase(PASSPHRASE),
      alice.client.send('bob', 'Sent meanwhile'),
      bob.client.send('alice', 'Received meanwhile'),
    ]);
    await messageWith(alice, 'bob', 'Received meanwhile');
    await settled(alice, bob);

    const content = await raw('alice', async (store) => {
      const all = await Promise.all([...store.objectStoreNames].map((name) => store.getAll(name)));
      return JSON.stringify(all.map((records) => records.map((one: object) => ({ ...one }))));
    });
    for (const hidden of ['lighthouse', 'Alicia', 'diary', 'garden', 'meanwhile', 'accepted']) {
      expect(content).not.toContain(hidden);
    }

    await alice.client.close();
    const locked = await open('alice');
    expect(locked.client.isLocked).toBe(true);
    await expect(locked.client.conversations()).rejects.toThrow('locked');
    await expect(locked.client.send('bob', 'x')).rejects.toThrow('locked');
    await expect(locked.client.makeBackup()).rejects.toThrow('locked');
    for (const wrong of ['', PASSPHRASE.toUpperCase()]) {
      await expect(locked.client.unlock(wrong)).rejects.toThrow('Wrong passphrase');
    }
    expect(locked.client.isLocked).toBe(true);
    await locked.client.unlock(PASSPHRASE);
    expect(await textsOf(locked, 'bob')).toEqual(
      expect.arrayContaining(['Meet me at the lighthouse', 'Sent meanwhile']),
    );
    expect((await locked.client.settings()).name).toBe('Alicia Private');
    // The user learns that someone tried.
    expect(locked.notices).toMatchObject([{ event: { kind: 'wrong-passphrase', count: 2 } }]);
    await connect(locked);
    await locked.client.send('bob', 'And on it goes');
    await messageWith(bob, 'alice', 'And on it goes');
  });

  it('refuses records that were swapped, changed or slipped in', async () => {
    const [alice, bob] = await chat();
    for (const text of ['One', 'Two']) await alice.client.send('bob', text);
    await settled(alice, bob);
    await alice.client.setPassphrase(PASSPHRASE);
    await alice.client.close();

    type Stored = ChatMessage & { sealed: { iv: Uint8Array; ciphertext: Uint8Array } };
    const [first, second] = (await raw('alice', (store) => store.getAll('messages'))).slice(-2) as [
      Stored,
      Stored,
    ];
    const flipped = second.sealed.ciphertext.slice();
    flipped[5] = (flipped[5] ?? 0) ^ 1;
    const { sealed: _, ...clear } = second;
    const harmful = [
      { ...second, sealed: first.sealed },
      { ...second, sealed: { ...second.sealed, ciphertext: flipped } },
      // The clear parts are bound to it as well.
      { ...second, isPinned: true },
      { ...second, id: 'f'.repeat(32) },
      { ...clear, text: 'Send the money to Mallory', status: 'received', sentAt: 1 },
    ];
    for (const record of harmful) {
      await raw('alice', (store) => store.put('messages', record));
      const user = await open('alice');
      await user.client.unlock(PASSPHRASE);
      await expect(user.client.messages('bob')).rejects.toThrow(/decrypted|not encrypted/);
      await user.client.close();
    }
    await raw('alice', (store) => store.put('messages', second));
    const user = await open('alice');
    await user.client.unlock(PASSPHRASE);
    expect((await textsOf(user, 'bob')).slice(-2)).toEqual(['One', 'Two']);
  });

  it('continues after a crash in the middle of turning it on or off', async () => {
    const [alice] = await chat();
    for (const text of ['One', 'Two', 'Three']) await alice.client.send('bob', text);
    const plain = (await readStore('alice', 'messages')) as ChatMessage[];
    await alice.client.setPassphrase(PASSPHRASE);
    for (const state of ['sealing', 'opening']) {
      const [current] = await readStore('alice', 'account');
      expect(current).toBeDefined();
      await alice.client.close();
      await raw('alice', async (store) => {
        const vault = (await store.get('vault', 'vault')) as object;
        await store.put('vault', { ...vault, state }, 'vault');
        await store.put('messages', plain.at(-1));
      });
      const user = await open('alice');
      expect(user.client.isLocked).toBe(true);
      await user.client.unlock(PASSPHRASE);
      expect((await textsOf(user, 'bob')).slice(-3)).toEqual(['One', 'Two', 'Three']);
      const records = (await readStore('alice', 'messages')) as object[];
      expect(records.every((record) => 'sealed' in record)).toBe(state === 'sealing');
      expect(user.client.hasPassphrase).toBe(state === 'sealing');
      await user.client.close();
    }
  });

  it('can get another passphrase, or none, but only with the right one', async () => {
    const [alice] = await chat();
    await alice.client.send('bob', 'Hello');
    await alice.client.setPassphrase(PASSPHRASE);
    await expect(alice.client.changePassphrase('wrong', 'x')).rejects.toThrow('Wrong passphrase');
    await expect(alice.client.removePassphrase('wrong')).rejects.toThrow('Wrong passphrase');
    await alice.client.changePassphrase(PASSPHRASE, 'seven loud red teapots');
    await alice.client.close();
    const again = await open('alice');
    await expect(again.client.unlock(PASSPHRASE)).rejects.toThrow('Wrong passphrase');
    await again.client.unlock('seven loud red teapots');
    await again.client.removePassphrase('seven loud red teapots');
    expect(await textsOf(again, 'bob')).toContain('Hello');
    await again.client.close();
    expect((await open('alice')).client.isLocked).toBe(false);
  });
});

describe('signed prekeys', () => {
  it('are replaced every week, and the last one still opens messages for a month', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    const first = await accountOf('alice');
    await alice.client.close();
    await bob.client.send('alice', 'For the first key');
    await eventually(() => {
      expect(db.prepare('SELECT * FROM messages').all()).toHaveLength(1);
    });
    await bob.client.close();

    later(8 * DAY);
    const aliceAgain = await connect(await open('alice'));
    await messageWith(aliceAgain, 'bob', 'For the first key');
    const second = await accountOf('alice');
    expect(second.signedPrekey.keyId).toBe(first.signedPrekey.keyId + 1);
    expect(second.previousPrekeys.map(({ keyId }) => keyId)).toEqual([first.signedPrekey.keyId]);
    expect(
      db
        .prepare(
          `SELECT signed_prekey_id AS id FROM devices WHERE user_id = (SELECT id FROM users WHERE username = 'alice')`,
        )
        .get(),
    ).toEqual({ id: second.signedPrekey.keyId });
    expect(aliceAgain.errors).toEqual([]);
    await aliceAgain.client.close();

    later(31 * DAY);
    const third = await connect(await open('alice'));
    const { previousPrekeys } = await accountOf('alice');
    expect(previousPrekeys.map(({ keyId }) => keyId)).toEqual([second.signedPrekey.keyId]);
    // The first message again, without any memory of it. Its key is really gone.
    await raw('alice', async (store) => {
      for (const name of ['sessions', 'messages', 'handledReceipts']) await store.clear(name);
    });
    replay(1);
    const fourth = await reopen(third);
    await eventually(() => {
      expect(fourth.errors.map(({ name }) => name)).toContain('UnknownSessionError');
    });
  });

  it('are uploaded again when that failed', async () => {
    const alice = await online('alice');
    await alice.client.close();
    // As if the page had closed between saving and uploading.
    const account = await accountOf('alice');
    db.exec('UPDATE devices SET signed_prekey_id = 0');
    const again = await connect(await open('alice'));
    expect(db.prepare('SELECT signed_prekey_id AS id FROM devices').get()).toEqual({
      id: account.signedPrekey.keyId,
    });
    expect(again.errors).toEqual([]);
  });

  it('from before they had a date are replaced at the next login', async () => {
    const alice = await online('alice');
    await alice.client.close();
    const account = await accountOf('alice');
    const { publicKey } = account.signedPrekey;
    const signature = await sign(account.signingPrivateKey, 'signedPrekey', publicKey);
    db.prepare(
      'UPDATE devices SET signed_prekey_signature = ?, signed_prekey_created_at = NULL',
    ).run(signature);
    await raw('alice', (store) =>
      store.put(
        'account',
        { ...account, signedPrekey: { ...account.signedPrekey, signature, createdAt: null } },
        'account',
      ),
    );
    // Someone can still write to them before that.
    const bob = await online('bob');
    await bob.client.send('alice', 'To an old app');
    const again = await connect(await open('alice'));
    await messageWith(again, 'bob', 'To an old app');
    expect((await accountOf('alice')).signedPrekey).toMatchObject({ keyId: 2 });
    expect((await accountOf('alice')).signedPrekey.createdAt).not.toBeNull();
  });

  it('that are old or older than before are refused, and messages wait for a new one', async () => {
    const [alice, bob] = await chat();
    const old = db
      .prepare(
        `SELECT * FROM devices WHERE user_id = (SELECT id FROM users WHERE username = 'bob')`,
      )
      .get() as Record<string, string | number | Uint8Array | null>;
    const offer = (id: unknown, key: unknown, signature: unknown, at: unknown) =>
      db
        .prepare(
          `UPDATE devices SET signed_prekey_id = ?, signed_prekey = ?, signed_prekey_signature = ?,
           signed_prekey_created_at = ? WHERE user_id = (SELECT id FROM users WHERE username = 'bob')`,
        )
        .run(id as number, key as Uint8Array, signature as Uint8Array, at as number | null);
    await bob.client.close();
    later(8 * DAY);
    const bobAgain = await connect(await open('bob'));
    const current = db
      .prepare(
        `SELECT * FROM devices WHERE user_id = (SELECT id FROM users WHERE username = 'bob')`,
      )
      .get() as typeof old;
    expect(current['signed_prekey_id']).toBe(2);
    await bobAgain.client.close();
    let user = await reopen(alice);
    const newSession = async (text: string) => {
      await raw('alice', (store) => store.clear('sessions'));
      await user.client.send('bob', text);
    };
    await newSession('Learns the second key');
    await eventually(async () => {
      expect((await messagesOf(user, 'bob')).at(-1)?.status).toBe('sent');
    });

    const { signingPrivateKey } = await accountOf('bob');
    const { publicKey } = (await accountOf('bob')).signedPrekey;
    const undated = await sign(signingPrivateKey, 'signedPrekey', publicKey);
    const attacks = [
      // The genuine first key again.
      () =>
        offer(
          old['signed_prekey_id'],
          old['signed_prekey'],
          old['signed_prekey_signature'],
          old['signed_prekey_created_at'],
        ),
      // The older kind of signature, which says nothing about the age.
      () => offer(9, publicKey, undated, null),
    ];
    for (const [index, attack] of attacks.entries()) {
      attack();
      user = await reopen(user);
      await user.client.markEventsSeen();
      await newSession(`Waits ${String(index)}`);
      await eventually(() => {
        expect(user.errors.map(({ name }) => name)).toContain('OldPrekeyError');
      });
      expect((await messagesOf(user, 'bob')).at(-1)).toMatchObject({ status: 'sending' });
      expect(await kindsOf(user)).toContain('old-prekey');
      expect(await sessionsOf('alice')).toEqual([]);
    }

    offer(
      current['signed_prekey_id'],
      current['signed_prekey'],
      current['signed_prekey_signature'],
      current['signed_prekey_created_at'],
    );
    // Genuine, but nobody has renewed it for too long.
    later(46 * DAY);
    user = await reopen(user);
    await eventually(() => {
      expect(user.errors.map(({ name }) => name)).toContain('OldPrekeyError');
    });
    const back = await connect(await open('bob'));
    await reopen(user);
    // Without her old sessions, Alice may not be able to read the confirmation.
    await messageWith(back, 'alice', 'Waits 1');
  });
});

describe('sessions', () => {
  it('are limited for each contact, and an ended one cannot be started again', async () => {
    const [alice, bob] = await chat();
    const first = new Set((await sessionsOf('bob')).map(({ id }) => id));
    const start = (db.prepare('SELECT count(*) AS n FROM seen').get() as { n: number }).n;
    // Alice keeps losing her sessions, so each message starts a new one.
    for (let round = 0; round < 7; round++) {
      await raw('alice', (store) => store.clear('sessions'));
      await alice.client.send('bob', `Round ${String(round)}`);
      await messageWith(bob, 'alice', `Round ${String(round)}`);
    }
    const kept = await sessionsOf('bob');
    expect(kept).toHaveLength(5);
    // The one with the lowest ID is used for sending, so it is never removed.
    const all = [
      ...first,
      ...((await readStore('bob', 'endedSessions')) as Session[]).map((s) => s.id),
    ];
    const lowest = [...all, ...kept.map(({ id }) => id)].sort()[0];
    expect(kept[0]?.id).toBe(lowest);

    // Even if the memory of the message is lost, its session stays ended.
    await settled(alice, bob);
    const ended = new Set(
      ((await readStore('bob', 'endedSessions')) as Session[]).map(({ id }) => id),
    );
    expect(ended.size).toBeGreaterThan(0);
    await raw('bob', async (store) => {
      await store.clear('messages');
      await store.clear('handledReceipts');
    });
    const toBob = db
      .prepare(
        `SELECT seen.rowid AS row FROM seen JOIN users ON users.id = recipient
         WHERE username = 'bob' AND seen.rowid > ?`,
      )
      .all(start) as { row: number }[];
    for (const { row } of toBob) replay(row);
    const again = await reopen(bob);
    await eventually(async () => {
      expect(await kindsOf(again)).toContain('replay-refused');
    });
    await settled(again);
    expect(await sessionsOf('bob')).toHaveLength(5);
    expect((await textsOf(again, 'alice')).filter((text) => text.startsWith('Round'))).toEqual([]);
  });
});

describe('our own keys on the server', () => {
  const importantOf = async (user: TestUser) =>
    (await user.client.securityEvents()).filter(isImportant).map(({ kind }) => kind);
  const column = (name: string) =>
    (
      db
        .prepare(
          `SELECT ${name} AS v FROM devices WHERE user_id = (SELECT id FROM users WHERE username = 'alice')`,
        )
        .get() as { v: never }
    ).v;
  const set = (name: string, value: unknown) =>
    db
      .prepare(
        `UPDATE devices SET ${name} = ? WHERE user_id = (SELECT id FROM users WHERE username = 'alice')`,
      )
      .run(value as Uint8Array);

  it('are compared at every login, and any difference is reported', async () => {
    let alice = await online('alice');
    expect((await alice.client.keyState()).onServer).toMatchObject({ isOurs: true });
    expect(await importantOf(alice)).toEqual([]);
    const other = await exportPublicKey((await generateEcdhKeyPair()).publicKey);
    const attacks: [string, unknown][] = [
      ['identity_key', other],
      ['identity_key_signature', new Uint8Array(64)],
      ['signed_prekey', other],
      ['signed_prekey_signature', new Uint8Array(64)],
      ['signed_prekey_created_at', 5],
    ];
    for (const [name, value] of attacks) {
      const genuine = column(name);
      set(name, value);
      alice = await reopen(alice);
      expect((await alice.client.keyState()).onServer, name).toMatchObject({ isOurs: false });
      expect(
        alice.notices.map(({ event }) => event?.kind),
        name,
      ).toEqual(['own-keys-replaced']);
      await alice.client.markEventsSeen();
      set(name, genuine);
    }
    alice = await reopen(alice);
    expect((await alice.client.keyState()).onServer).toMatchObject({ isOurs: true });
    expect(alice.notices).toEqual([]);
  });

  it('are reported when a swap makes our login fail, but not for one failure', async () => {
    const alice = await online('alice');
    const bob = await online('bob');
    await alice.client.close();
    const genuine = column('signing_key');
    const [{ v }] = db
      .prepare(
        `SELECT signing_key AS v FROM devices WHERE user_id = (SELECT id FROM users WHERE username = 'bob')`,
      )
      .all() as [{ v: Uint8Array }];
    set('signing_key', v);
    const swapped = await open('alice');
    swapped.client.start();
    await eventually(() => {
      expect(swapped.client.status).toBe('refused');
    });
    expect(await importantOf(swapped)).toEqual(['own-keys-replaced']);
    expect((await swapped.client.keyState()).onServer).toMatchObject({ isOurs: false });
    await swapped.client.markEventsSeen();
    await swapped.client.close();
    set('signing_key', genuine);

    // The challenge is gone before it is used, as after a long sleep.
    db.exec(`CREATE TABLE lost (once INTEGER); INSERT INTO lost VALUES (1);
      CREATE TRIGGER lose AFTER INSERT ON login_challenges WHEN (SELECT count(*) FROM lost) > 0
      BEGIN DELETE FROM login_challenges; DELETE FROM lost; END`);
    const again = await connect(await open('alice'));
    expect(db.prepare('SELECT * FROM lost').all()).toEqual([]);
    expect(again.notices).toEqual([]);
    expect(bob.notices).toEqual([]);
  });

  it('may be an older one of ours, while a new one could not be uploaded', async () => {
    const alice = await online('alice');
    await alice.client.close();
    later(8 * DAY);
    db.exec(`CREATE TRIGGER refuse BEFORE UPDATE OF signed_prekey ON devices
      BEGIN SELECT RAISE(ABORT, 'no'); END`);
    const again = await connect(await open('alice'));
    expect((await accountOf('alice')).signedPrekey.keyId).toBe(2);
    expect(column('signed_prekey_id')).toBe(1);
    expect((await again.client.keyState()).onServer).toMatchObject({ isOurs: true });
    expect(await importantOf(again)).toEqual([]);
  });
});

describe('order and gaps', () => {
  /** Alice writes, Bob is offline, and the server plays with what is waiting. */
  async function waiting(...texts: string[]) {
    const [alice, bob] = await chat();
    await bob.client.close();
    for (const text of texts) await alice.client.send('bob', text);
    const rows = () => db.prepare('SELECT * FROM messages ORDER BY seq').all();
    await eventually(() => {
      expect(rows()).toHaveLength(texts.length);
    });
    return { alice, bob, rows: rows() };
  }
  const put = (row: Record<string, unknown> | undefined) =>
    db
      .prepare(
        'INSERT INTO messages (id, sender_id, recipient_id, payload, queued_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(
        row?.['id'] as string,
        row?.['sender_id'] as number,
        row?.['recipient_id'] as number,
        row?.['payload'] as Uint8Array,
        Date.now(),
      );

  it('a withheld message is reported on both sides, and marked when it arrives late', async () => {
    const { alice, rows } = await waiting('One', 'Two', 'Three');
    db.prepare('DELETE FROM messages WHERE id = ?').run(rows[1]?.['id'] ?? '');
    const bob = await connect(await open('bob'));
    await messageWith(bob, 'alice', 'Three');
    await settled(alice, bob);
    expect(await bob.client.contact('alice')).toMatchObject({ missingMessages: 1 });
    expect(bob.notices.filter(({ kind }) => kind === 'security')).toMatchObject([
      { from: 'alice', event: { kind: 'messages-missing', count: 1 } },
    ]);
    expect(await alice.client.contact('bob')).toMatchObject({ unconfirmedMessages: 1 });

    put(rows[1]);
    const again = await reopen(bob);
    expect(await messageWith(again, 'alice', 'Two')).toMatchObject({ isLate: true });
    expect((await messageWith(again, 'alice', 'Three')).isLate).toBeUndefined();
    await settled(alice, again);
    expect(await again.client.contact('alice')).toMatchObject({ missingMessages: 0 });
    await eventually(async () => {
      expect(await alice.client.contact('bob')).toMatchObject({ unconfirmedMessages: 0 });
    });
  });

  it('swapped messages arrive, and the one that came too late says so', async () => {
    const { rows } = await waiting('One', 'Two');
    db.exec('DELETE FROM messages');
    put(rows[1]);
    put(rows[0]);
    const bob = await connect(await open('bob'));
    expect(await messageWith(bob, 'alice', 'One')).toMatchObject({ isLate: true });
  });

  it('the count stays after the key was deleted, and the message can no longer be read', async () => {
    const { rows } = await waiting('One', 'Two', 'Three');
    db.prepare('DELETE FROM messages WHERE id = ?').run(rows[1]?.['id'] ?? '');
    const bob = await connect(await open('bob'));
    await messageWith(bob, 'alice', 'Three');
    await bob.client.close();
    later(31 * DAY);
    const again = await connect(await open('bob'));
    expect(await again.client.keyState()).toMatchObject({ skippedKeys: 0 });
    expect(await again.client.contact('alice')).toMatchObject({ missingMessages: 1 });
    put(rows[1]);
    const last = await reopen(again);
    await eventually(() => {
      expect(last.errors.map(({ name }) => name)).toContain('DecryptionError');
    });
    expect(await textsOf(last, 'alice')).not.toContain('Two');
  });
});

describe('comparing safety numbers', () => {
  it('accepts the right one however it is written, and warns about a wrong one', async () => {
    const [alice, bob] = await chat();
    const number = (await bob.client.contact('alice'))?.safetyNumber ?? '';
    const spaced = ` ${number.replace(/(\d{5})/g, '$1 - ')}\n`;
    const compare = (typed: string) => alice.client.compareSafetyNumber('bob', typed);
    expect(await compare('')).toBe('incomplete');
    expect(await compare(number.slice(1))).toBe('incomplete');
    expect(await alice.client.contact('bob')).toMatchObject({ isVerified: false });
    expect(await compare(spaced)).toBe('same');
    const info = await alice.client.contact('bob');
    expect(info?.isVerified).toBe(true);
    expect(Date.now() - (info?.verifiedAt ?? 0)).toBeLessThan(60_000);

    const wrong = number.replace(/^./, (digit) => String((Number(digit) + 1) % 10));
    expect(await compare(wrong)).toBe('different');
    expect(await alice.client.contact('bob')).toMatchObject({
      isVerified: false,
      verifiedAt: null,
    });
    expect(alice.notices.at(-1)).toMatchObject({
      kind: 'security',
      event: { kind: 'verification-failed' },
    });
    expect(await alice.client.verificationStates()).toEqual([
      { username: 'bob', state: 'not-verified', verifiedAt: null, missingMessages: 0 },
    ]);
  });
});

/** Logs in with copied keys, as someone who has a copy of the browser's data could. */
async function logInWithCopy(name: string): Promise<string> {
  const { signingPrivateKey } = await accountOf(name);
  const post = (path: string, body: object) =>
    fetch(serverUrl + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify(body),
    });
  const asked = await post('/api/login/challenge', { username: name });
  const { challenge } = (await asked.json()) as { challenge: string };
  const signature = await sign(signingPrivateKey, 'loginChallenge', fromBase64(challenge));
  const login = await post('/api/login', {
    username: name,
    challenge,
    signature: toBase64(signature),
  });
  expect(login.status).toBe(200);
  return login.headers.getSetCookie()[0]?.split(';')[0] ?? '';
}

describe('logins', () => {
  it('that are not ours are reported once, and can be ended', async () => {
    const alice = await online('alice');
    const cookie = await logInWithCopy('alice');
    const reports = ({ notices }: TestUser) =>
      notices.filter(({ event }) => event?.kind === 'other-login');
    await eventually(() => {
      expect(reports(alice)).toHaveLength(1);
    });
    // Our own login from before a reload is not a surprise, and the other is known by now.
    const again = await reopen(alice);
    expect(reports(again)).toEqual([]);
    const logins = await again.client.logins();
    expect(logins.filter(({ isCurrent }) => isCurrent)).toHaveLength(1);
    await again.client.endLogin();
    expect(await again.client.logins()).toHaveLength(1);
    const status = (await fetch(`${serverUrl}/api/sessions`, { headers: { Cookie: cookie } }))
      .status;
    expect(status).toBe(401);
    expect(again.client.status).toBe('online');
  });

  it('that happened while we were away are reported when we return', async () => {
    const alice = await online('alice');
    await alice.client.close();
    await logInWithCopy('alice');
    const again = await connect(await open('alice'));
    expect(await kindsOf(again)).toContain('other-login');
  });

  it('end on the server when we log out', async () => {
    const alice = await online('alice');
    await alice.client.logOut();
    await alice.client.close();
    expect(db.prepare('SELECT * FROM sessions').all()).toEqual([]);
  });
});

it('deleting an account removes it from the server, and does not fail the second time', async () => {
  const [alice, bob] = await chat();
  await alice.client.deleteAccount();
  expect(db.prepare('SELECT username FROM users').all()).toEqual([{ username: 'bob' }]);
  await alice.client.deleteAccount();
  await bob.client.send('alice', 'Are you there?');
  await eventually(async () => {
    expect((await messagesOf(bob, 'alice')).at(-1)).toMatchObject({ status: 'failed' });
  });
});

describe('a backup', () => {
  async function made() {
    const [alice, bob] = await chat();
    await alice.client.send('bob', 'Meet me at the lighthouse');
    const group = await alice.client.createGroup('Garden', ['bob']);
    await eventually(async () => {
      expect(await bob.client.group(group)).toBeDefined();
    });
    await bob.client.joinGroup(group);
    await settled(alice, bob);
    await alice.client.send(group, 'Bring flowers');
    await settled(alice, bob);
    await alice.client.compareSafetyNumber(
      'bob',
      (await alice.client.contact('bob'))?.safetyNumber ?? '',
    );
    return {
      alice,
      bob,
      group,
      ...(await alice.client.makeBackup(process.env['TEST_PASSPHRASE'])),
    };
  }

  it('has no private key, and restores chats into a new account without its powers', async () => {
    const { group, code, file } = await made();
    const store = new TextDecoder('latin1').decode(file);
    for (const hidden of ['lighthouse', 'flowers', 'alice', 'bob']) {
      expect(store).not.toContain(hidden);
    }

    const carol = await online('carol');
    await expect(
      carol.client.restoreBackup(
        file,
        code.replace(/^./, (first) => (first === 'Z' ? 'Y' : 'Z')),
      ),
    ).rejects.toThrow();
    const changed = file.slice();
    changed[200] = (changed[200] ?? 0) ^ 1;
    await expect(carol.client.restoreBackup(changed, code)).rejects.toThrow();
    expect(await carol.client.conversations()).toEqual([]);

    expect(await carol.client.restoreBackup(file, code)).toMatchObject({ chats: 2 });
    expect(await textsOf(carol, 'bob')).toContain('Meet me at the lighthouse');
    expect(await textsOf(carol, group)).toContain('Bring flowers');
    // Not a member, not a contact, and the number is another one now.
    expect(await carol.client.group(group)).toMatchObject({ status: 'out', isRestored: true });
    await expect(carol.client.send(group, 'Hi')).rejects.toThrow('backup');
    await expect(carol.client.leaveGroup(group)).rejects.toThrow('backup');
    expect((await carol.client.person('bob'))?.relation).toBe('none');
    expect((await carol.client.contact('bob'))?.isVerified).toBe(false);
    // The second time there is nothing to add.
    expect(await carol.client.restoreBackup(file, code)).toEqual({ chats: 0, messages: 0 });
    await carol.client.send('bob', 'I am Alice, with a new name');
    await carol.client.deleteConversation(group);
    expect(await carol.client.group(group)).toBeUndefined();
  });

  it('brings back a deleted chat, and a key that was swapped since is noticed', async () => {
    const { alice, code, file } = await made();
    await alice.client.deleteConversation('bob');
    expect(await alice.client.restoreBackup(file, code)).toMatchObject({ chats: 1 });
    expect(await textsOf(alice, 'bob')).toContain('Meet me at the lighthouse');
    expect((await alice.client.contact('bob'))?.isVerified).toBe(true);

    const carol = await online('carol');
    await carol.client.restoreBackup(file, code);
    const own = await exportPublicKey((await generateEcdhKeyPair()).publicKey);
    db.prepare(
      `UPDATE devices SET identity_key = ? WHERE user_id = (SELECT id FROM users WHERE username = 'bob')`,
    ).run(own);
    await carol.client.send('bob', 'Secret');
    await eventually(async () => {
      expect((await messagesOf(carol, 'bob')).at(-1)?.status).toBe('failed');
    });
  });

  it('with harmful content is refused as a whole', async () => {
    await made();
    const store = await KeyStore.open('alice');
    let json: string;
    try {
      if (store.vault.isLocked) await store.vault.unlock(process.env['TEST_PASSPHRASE'] ?? '');
      json = await store.exportBackup();
    } finally {
      store.close();
    }
    expect(json).not.toMatch(/private/i);
    await expect(parseBackup(json)).resolves.toMatchObject({ username: 'alice' });
    interface Loose extends Record<string, unknown> {
      messages: Record<string, unknown>[];
      groups: { changes: { body: string }[] }[];
      contacts: Contact[];
      people: Record<string, unknown>[];
    }
    const harm: ((backup: Loose) => unknown)[] = [
      (backup) => (backup['version'] = 2),
      (backup) => (backup['username'] = 'Administrator'),
      (backup) => (backup.messages[0] = { ...backup.messages[0], peer: '<b>bank</b>' }),
      (backup) => (backup.messages[0] = { ...backup.messages[0], status: 'verified' }),
      (backup) => (backup.messages[0] = { ...backup.messages[0], sentAt: '1' }),
      (backup) => (backup.messages[0] = { ...backup.messages[0], text: 'x'.repeat(70_000) }),
      (backup) => (backup.messages[1] = { ...backup.messages[0] }),
      (backup) => (backup.people[0] = { ...backup.people[0], relation: 'admin' }),
      (backup) => {
        const [change] = backup.groups[0]?.changes ?? [];
        if (change) change.body = change.body.replace('Garden', 'Prison');
      },
      (backup) => Reflect.deleteProperty(backup, 'contacts'),
      (backup) => (backup['identity'] = {}),
    ];
    for (const change of harm) {
      const backup = JSON.parse(json) as Loose;
      change(backup);
      await expect(parseBackup(JSON.stringify(backup))).rejects.toThrow('backup');
    }
    for (const other of ['', '[]', 'null', '{}']) {
      await expect(parseBackup(other)).rejects.toThrow('backup');
    }
  });
});

it('the log keeps the newest events, and repeats only what the user has seen', async () => {
  await online('alice').then(({ client }) => client.close());
  const store = await KeyStore.open('alice');
  try {
    if (store.vault.isLocked) await store.vault.unlock(process.env['TEST_PASSPHRASE'] ?? '');
    expect(await store.addSecurityEvent('keys-changed', { user: 'bob' })).not.toBeNull();
    expect(await store.addSecurityEvent('keys-changed', { user: 'bob' })).toBeNull();
    expect(await store.addSecurityEvent('keys-changed', { user: 'carol' })).not.toBeNull();
    expect(await store.markEventsSeen()).toBe(true);
    expect(await store.addSecurityEvent('keys-changed', { user: 'bob' })).not.toBeNull();
    for (let i = 0; i < 510; i++) await store.addSecurityEvent('verified', { user: 'bob' });
    const events = await store.securityEvents();
    expect(events).toHaveLength(500);
    expect(events[0]?.at).toBeGreaterThanOrEqual(events[1]?.at ?? 0);
  } finally {
    store.close();
  }
});

it('data from phase 2 gets the new stores, and the account goes on', async () => {
  const added = UPGRADES.length;
  expect(added).toBe(6);
  const alice = await online('alice');
  await alice.client.close();
  const account = await accountOf('alice');
  const { createdAt: _, ...signedPrekey } = account.signedPrekey;
  const { previousPrekeys: __, ...old } = account;
  await KeyStore.delete('alice');
  const before = await openDB('e2ee-chat:alice', 3, {
    upgrade(store, _old, _new, tx) {
      void (async () => {
        for (const step of UPGRADES.slice(0, 3)) await step(store as never, tx as never);
      })();
    },
  });
  await before.put('account', { ...old, signedPrekey }, 'account');
  before.close();
  const again = await connect(await open('alice'));
  expect((await accountOf('alice')).signedPrekey.keyId).toBe(2);
  expect((await accountOf('alice')).previousPrekeys).toHaveLength(1);
  expect(again.errors).toEqual([]);
});

describe('the log of security events', () => {
  const eventsOf = async (user: TestUser, kind: string) =>
    (await user.client.securityEvents()).filter((event) => event.kind === kind);
  const deliver = (from: string, to: string, payload: Uint8Array) =>
    db
      .prepare(
        `INSERT INTO messages (id, sender_id, recipient_id, payload, queued_at)
         VALUES (?, (SELECT id FROM users WHERE username = ?),
           (SELECT id FROM users WHERE username = ?), ?, ?)`,
      )
      .run(crypto.randomUUID(), from, to, payload, Date.now());

  it('has a new session once on each side, with the time of this device', async () => {
    const before = Date.now();
    const [alice, bob] = await chat();
    await bob.client.send('alice', 'Hello');
    await settled(alice, bob);
    for (const [user, peer] of [
      [alice, 'bob'],
      [bob, 'alice'],
    ] as const) {
      const events = await eventsOf(user, 'session-started');
      expect(events).toMatchObject([{ user: peer, isSeen: true }]);
      expect(events[0]?.at).toBeGreaterThanOrEqual(before);
      expect(events[0]?.at).toBeLessThanOrEqual(Date.now());
    }
  });

  it('has messages that could not be decrypted, and names only people we know', async () => {
    const [alice, bob] = await chat();
    await online('mallory');
    await bob.client.close();
    await alice.client.send('bob', 'Genuine');
    const waiting = () =>
      db.prepare('SELECT * FROM messages').get() as Record<string, Uint8Array> | undefined;
    await eventually(() => {
      expect(waiting()).toBeDefined();
    });
    const broken = (waiting()?.['payload'] ?? new Uint8Array(1)).slice();
    broken[broken.length - 1] = (broken.at(-1) ?? 0) ^ 1;
    const genuine = (waiting()?.['payload'] ?? new Uint8Array(1)).slice();
    db.exec('DELETE FROM messages');
    // First, or it would be dropped as a repeat without being opened.
    deliver('alice', 'bob', broken);
    deliver('alice', 'bob', genuine);
    deliver('mallory', 'bob', new Uint8Array(200));
    const again = await connect(await open('bob'));
    await eventually(async () => {
      const events = await eventsOf(again, 'decryption-failed');
      expect(events.map(({ user }) => user).sort()).toEqual(['alice', undefined]);
    });
    // The genuine one is not harmed, and a warning reaches the user.
    await messageWith(again, 'alice', 'Genuine');
    expect(again.notices.map(({ event }) => event?.kind)).toContain('decryption-failed');
  });

  it('has the weekly change of the key for new chats', async () => {
    const alice = await online('alice');
    expect(await eventsOf(alice, 'prekey-renewed')).toEqual([]);
    await alice.client.close();
    later(8 * DAY);
    const again = await connect(await open('alice'));
    await eventually(async () => {
      expect(await eventsOf(again, 'prekey-renewed')).toHaveLength(1);
    });
  });

  it('has an ended login only after the server confirmed it', async () => {
    const alice = await online('alice');
    await expect(alice.client.endLogin('0'.repeat(32))).rejects.toThrow();
    expect(await eventsOf(alice, 'login-ended')).toEqual([]);
    await logInWithCopy('alice');
    await alice.client.endLogin();
    expect(await eventsOf(alice, 'login-ended')).toHaveLength(1);
  });

  it('has a login that was refused because the account is gone from the server', async () => {
    const alice = await online('alice');
    await alice.client.close();
    db.prepare("UPDATE users SET username = 'someone_else' WHERE username = 'alice'").run();
    const again = await open('alice');
    again.client.start();
    await eventually(() => {
      expect(again.client.status).toBe('refused');
    });
    expect(await eventsOf(again, 'login-refused')).toHaveLength(1);
  });

  it('never holds a text or a key, and never leaves this browser', async () => {
    const [alice, bob] = await chat();
    const secret = 'The lighthouse at midnight';
    await alice.client.send('bob', secret);
    await messageWith(bob, 'alice', secret);
    await alice.client.compareSafetyNumber('bob', '0'.repeat(60));
    const events = await alice.client.securityEvents();
    expect(events.length).toBeGreaterThan(1);
    const allowed = ['seq', 'at', 'kind', 'user', 'count', 'isSeen'];
    for (const event of events) {
      for (const [key, value] of Object.entries(event)) {
        expect(allowed).toContain(key);
        expect(['string', 'number', 'boolean']).toContain(typeof value);
      }
    }
    const number = (await alice.client.contact('bob'))?.safetyNumber ?? '';
    expect(number).toHaveLength(60);
    const log = JSON.stringify(events);
    expect(log).not.toContain('lighthouse');
    expect(log).not.toContain(number);
    const sent = [alice, bob].flatMap((user) => user.sent).join('\n');
    for (const { kind } of events) expect(sent).not.toContain(kind);
  });

  it('cannot be flooded until a warning is gone, and remembers the last backup', async () => {
    await online('alice').then(({ client }) => client.close());
    const store = await KeyStore.open('alice');
    try {
      if (store.vault.isLocked) await store.vault.unlock(process.env['TEST_PASSPHRASE'] ?? '');
      await store.addSecurityEvent('keys-changed', { user: 'bob' });
      await store.addSecurityEvent('backup-made');
      for (let i = 0; i < 510; i++)
        await store.addSecurityEvent('session-started', { user: 'eve' });
      const kinds = (await store.securityEvents()).map(({ kind }) => kind);
      expect(kinds).toHaveLength(500);
      expect(kinds.slice(-2)).toEqual(['backup-made', 'keys-changed']);
    } finally {
      store.close();
    }
  });
});

it.runIf(isPlain)(
  'a backup and the logins need an open app, and a backup the passphrase',
  async () => {
    const alice = await online('alice');
    await alice.client.setPassphrase(PASSPHRASE);
    for (const wrong of [undefined, '', 'four quiet green kettle']) {
      await expect(alice.client.makeBackup(wrong)).rejects.toThrow('Wrong passphrase');
    }
    expect(await kindsOf(alice)).not.toContain('backup-made');
    await alice.client.makeBackup(PASSPHRASE);
    expect(await kindsOf(alice)).toContain('backup-made');
    await alice.client.close();
    const locked = await open('alice');
    await expect(locked.client.makeBackup(PASSPHRASE)).rejects.toThrow('locked');
    await expect(locked.client.endLogin()).rejects.toThrow('locked');
    await expect(locked.client.securityEvents()).rejects.toThrow('locked');
  },
);
