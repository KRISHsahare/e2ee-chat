/** Linking a new device, from both sides, through the real server. */
import {
  type SignedDeviceList,
  type SignedIdentity,
  createSignedIdentity,
  deviceIdOf,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  openDeviceList,
  openLink,
  openLinkMessage,
  proveDevice,
  sealLinkMessage,
  signDeviceList,
} from '@e2ee-chat/crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../server/src/database.ts';
import type { ChatClient } from '../src/client/chat-client.ts';
import type { Account } from '../src/client/key-store.ts';
import { Browser, link, linkings, meet, reach, showCode } from './devices.ts';
import { itPlain } from './passphrase.ts';
import {
  type Network,
  type TestUser,
  befriend,
  connect,
  db,
  eventually,
  filesPath,
  online,
  open,
  readStore,
  replaceServer,
  settled,
  startNetwork,
  textsOf,
} from './network.ts';

const LIMIT = { devicesPerUser: 3 };
startNetwork(LIMIT);

const kinds = async (client: ChatClient) => (await client.securityEvents()).map(({ kind }) => kind);
const firstAccount = async () => (await readStore('alice', 'account'))[0] as Account;
const wrong = (number: string) =>
  number.replace(/\d$/, (digit) => String((Number(digit) + 1) % 10));
/** Without those that name only the first device. Every account signs such a list when it starts. */
const listsOnServer = () => {
  const lists = db.prepare('SELECT body FROM device_lists').all() as { body: string }[];
  return lists.filter(({ body }) => devicesIn({ body }) > 1).length;
};
const numberOf = ({ body }: SignedDeviceList) => (JSON.parse(body) as { number: number }).number;
const devicesIn = (list: { body: string } | undefined) =>
  list ? (JSON.parse(list.body) as { devices: unknown[] }).devices.length : 0;
const urlOf = (input: RequestInfo | URL) =>
  input instanceof Request ? input.url : input.toString();
/** Every request fails, as without a connection. */
const offline: Network = () => () => Promise.reject(new TypeError('Failed to fetch'));

/** What the server has, made by whoever holds these keys. */
function putList(user: string, { body, signature }: SignedDeviceList, number: number): void {
  db.prepare(
    `INSERT INTO device_lists (user_id, number, body, signature)
     SELECT id, ?, ?, ? FROM users WHERE username = ?`,
  ).run(number, body, signature, user);
}

describe('linking a device', () => {
  it('works from the code to the first login', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    const { username } = await link(alice, browser);
    expect(username).toBe('alice');

    const { canManage, hasRoom, devices } = await alice.client.ownDevices();
    expect([canManage, hasRoom]).toEqual([true, true]);
    expect(devices).toMatchObject([
      { isFirst: true, isCurrent: true, isReady: true },
      { isFirst: false, isCurrent: false, isReady: true },
    ]);
    expect(await kinds(alice.client)).toContain('device-linked');
    expect(alice.notices).toEqual([]);

    expect(await browser.client.hasAccount()).toBe(true);
    expect(await browser.client.isLinkedDevice()).toBe(true);
    await connect(browser.user as TestUser);
    expect((await kinds(browser.client)).filter((kind) => kind !== 'vault-on')).toEqual([]);
    expect((await browser.client.ownDevices()).canManage).toBe(false);
    await eventually(async () => {
      expect((await alice.client.ownDevices()).devices[1]?.isConnected).toBe(true);
    });
  });

  it('gives the new device its own private keys, which never leave it', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    await link(alice, browser);
    const [first, second] = [await firstAccount(), await browser.account()];
    expect(second.identity.identityKey).not.toEqual(first.identity.identityKey);
    expect(second.identity.signingKey).not.toEqual(first.identity.signingKey);
    expect(second.linkedTo).toEqual(first.identity);
    for (const { identityPrivateKey, signingPrivateKey } of [first, second]) {
      expect(identityPrivateKey.extractable).toBe(false);
      expect(signingPrivateKey.extractable).toBe(false);
    }
    // What was only for linking is gone.
    expect(second.pendingLink).toBeUndefined();
  });

  it('tells the server neither the code nor the number', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    const { code, number } = await link(alice, browser);
    const sent = [...alice.sent, ...(browser.user?.sent ?? [])].join('\n');
    expect(sent).toContain('/api/links');
    expect(sent.replaceAll('-', '')).not.toContain(code.replaceAll('-', ''));
    expect(sent.replaceAll(' ', '')).not.toContain(number.replaceAll(' ', ''));
  });

  it('changes nothing for contacts: same safety number, and chats go on', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await alice.client.send('bob', 'before');
    await settled(alice, bob);
    const before = (await bob.client.contact('alice'))?.safetyNumber;
    await link(alice, await Browser.start());
    await bob.client.send('alice', 'after');
    await eventually(async () => {
      expect(await textsOf(alice, 'bob')).toEqual(['before', 'after']);
    });
    expect((await bob.client.contact('alice'))?.safetyNumber).toBe(before);
    expect((await bob.client.contact('alice'))?.hasNewKeys).toBe(false);
  });

  it('sends messages from the new device too, which do not look like swapped keys', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    const browser = await Browser.start();
    await link(alice, browser);
    await connect(browser.user as TestUser);
    await browser.client.addContact('bob');
    await eventually(async () => {
      expect((await bob.client.person('alice'))?.relation).toBe('incoming');
    });
    expect((await bob.client.contact('alice'))?.hasNewKeys).toBe(false);
    expect(bob.errors).toEqual([]);
  });

  it('links a second one, tells the first linked one, and does not disturb it', async () => {
    const alice = await online('alice');
    const [phone, tablet] = [await Browser.start(), await Browser.start()];
    await link(alice, phone);
    await connect(phone.user as TestUser);
    const keys = (await phone.account()).identity;
    await link(alice, tablet);
    await eventually(async () => {
      expect(await kinds(phone.client)).toContain('device-added');
    });
    expect(phone.user?.notices).toMatchObject([{ kind: 'security' }]);
    expect((await phone.account()).identity).toEqual(keys);
    expect((await phone.client.ownDevices()).devices).toHaveLength(3);
    expect(await kinds(phone.client)).not.toContain('other-login');
    expect(await kinds(alice.client)).not.toContain('other-login');
    expect((await alice.client.ownDevices()).hasRoom).toBe(false);
  });

  it('refuses one more than the server allows, before signing anything', async () => {
    const alice = await online('alice');
    await link(alice, await Browser.start());
    await link(alice, await Browser.start());
    const lists = listsOnServer();
    const { first, number } = await meet(alice, await Browser.start());
    await first.approve(number);
    expect(await reach(first, 'failed')).toMatchObject({ problem: 'too_many_devices' });
    expect(listsOnServer()).toBe(lists);
    expect((await alice.client.ownDevices()).devices).toHaveLength(3);
  });
});

describe('the code', () => {
  it('alone links nothing: without the number there is no list and no login', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    await meet(alice, browser);
    expect(listsOnServer()).toBe(0);
    expect(devicesIn((await firstAccount()).deviceList)).toBeLessThan(2);
    await expect(browser.client.logIn()).rejects.toMatchObject({ code: 'unknown_device' });
  });

  it('works for one device only (QR replay)', async () => {
    const alice = await online('alice');
    const [browser, thief] = [await Browser.start(), await Browser.start()];
    const { first, second, code, number } = await meet(alice, browser);
    const late = thief.enter(code);
    expect(await reach(late, 'failed')).toEqual({ name: 'failed', problem: 'already_used' });
    await first.approve(number);
    await reach(second, 'linked');
    await reach(first, 'linked');
    // After it was used, it is gone altogether.
    await eventually(async () => {
      const again = (await Browser.start()).enter(code);
      expect(await reach(again, 'failed')).toEqual({ name: 'failed', problem: 'ended' });
    });
    expect((await alice.client.ownDevices()).devices).toHaveLength(2);
  });

  it('is refused if it cannot be a code, without asking the server', async () => {
    const browser = await Browser.start();
    const linking = browser.enter('not a code');
    expect(await reach(linking, 'failed')).toEqual({ name: 'failed', problem: 'wrong_code' });
    expect(browser.user?.sent).toEqual([]);
    const unknown = browser.enter('0'.repeat(32));
    expect(await reach(unknown, 'failed')).toEqual({ name: 'failed', problem: 'ended' });
  });

  describe('when it expires', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
    afterEach(() => vi.useRealTimers());

    it('ends on both devices if nobody used it', async () => {
      const alice = await online('alice');
      const { first, code } = await showCode(alice);
      vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
      expect(await reach(first, 'failed')).toEqual({ name: 'failed', problem: 'ended' });
      const late = (await Browser.start()).enter(code);
      expect(await reach(late, 'failed')).toEqual({ name: 'failed', problem: 'ended' });
    });

    it('signs nothing if the user agrees too late', async () => {
      const alice = await online('alice');
      const { first, second, number } = await meet(alice, await Browser.start());
      vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
      await first.approve(number);
      expect(await reach(first, 'failed')).toEqual({ name: 'failed', problem: 'ended' });
      expect(await reach(second, 'failed')).toEqual({ name: 'failed', problem: 'ended' });
      expect(listsOnServer()).toBe(0);
      expect(devicesIn((await firstAccount()).deviceList)).toBeLessThan(2);
    });

    it('says so if the new device never confirms, and the user can remove it', async () => {
      const alice = await online('alice');
      const browser = await Browser.start();
      const { first, number } = await meet(alice, browser);
      browser.network = offline;
      await first.approve(number);
      await reach(first, 'waiting');
      vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
      expect(await reach(first, 'failed')).toEqual({ name: 'failed', problem: 'not_confirmed' });
      expect(await kinds(alice.client)).not.toContain('device-linked');
      const lost = (await alice.client.ownDevices()).devices[1];
      expect(lost?.isReady).toBe(false);
      await alice.client.removeDevice(lost?.id ?? '');
      expect((await alice.client.ownDevices()).devices).toHaveLength(1);
    });
  });
});

describe('the number', () => {
  it('has to be typed right. After three wrong ones nothing is linked', async () => {
    const alice = await online('alice');
    const { first, second, number } = await meet(alice, await Browser.start());
    expect(number.replaceAll(' ', '')).toMatch(/^\d{20}$/);
    // Not finished yet, which is not a wrong number.
    expect(await first.approve(number.slice(0, 10))).toBe(false);
    expect(first.step()).toEqual({ name: 'compare', wrongNumbers: 0 });
    expect(await first.approve(wrong(number))).toBe(false);
    expect(await first.approve(wrong(number))).toBe(false);
    expect(first.step()).toEqual({ name: 'compare', wrongNumbers: 2 });
    expect(await first.approve(wrong(number))).toBe(false);
    expect(first.step()).toEqual({ name: 'failed', problem: 'numbers_differ' });
    expect(await first.approve(number)).toBe(false);
    expect(await reach(second, 'failed')).toEqual({ name: 'failed', problem: 'ended' });
    expect(listsOnServer()).toBe(0);
    expect(await kinds(alice.client)).toContain('link-refused');
  });

  it('is accepted after one mistake, and with other spaces', async () => {
    const alice = await online('alice');
    const { first, number } = await meet(alice, await Browser.start());
    await first.approve(wrong(number));
    expect(await first.approve(`  ${number.replaceAll(' ', '')} `)).toBe(true);
    await reach(first, 'linked');
  });

  it('is another one if someone else used the code first', async () => {
    const alice = await online('alice');
    const { first, code } = await showCode(alice);
    const thief = (await Browser.start()).enter(code);
    const { number: theirs } = await reach(thief, 'number');
    await reach(first, 'compare');
    const own = (await Browser.start()).enter(code);
    // The user's own device shows no number at all, so there is nothing to type.
    expect(await reach(own, 'failed')).toMatchObject({ problem: 'already_used' });
    await first.refuse();
    expect(first.step()).toMatchObject({ problem: 'numbers_differ' });
    expect(theirs).toHaveLength(20);
    expect(await reach(thief, 'failed')).toMatchObject({ problem: 'ended' });
    expect(listsOnServer()).toBe(0);
  });
});

describe('when something goes wrong on the way', () => {
  it('goes on by itself after the network was away on either side', async () => {
    let isAway = false;
    const alice = await open(
      'alice',
      (send) => (input, init) =>
        isAway ? Promise.reject(new TypeError('Failed to fetch')) : send(input, init),
    );
    await alice.client.signUp();
    await connect(alice);
    const browser = await Browser.start();
    const { first, second, number } = await meet(alice, browser);
    isAway = true;
    browser.network = offline;
    await first.approve(number);
    await eventually(() => {
      expect([first.isOffline(), second.isOffline()]).toEqual([true, true]);
    });
    expect(first.step().name).toBe('saving');
    expect(listsOnServer()).toBe(0);
    isAway = false;
    browser.network = (send) => send;
    await reach(first, 'linked');
    await reach(second, 'linked');
    expect(first.isOffline()).toBe(false);
  });

  it('signs one list only, even if the answer to it is lost', async () => {
    let lost = 0;
    const alice = await open('alice', (send) => async (input, init) => {
      const response = await send(input, init);
      const isList = init?.method === 'PUT' && urlOf(input).endsWith('/api/devices');
      if (isList && lost < 2) {
        lost += 1;
        throw new TypeError('Failed to fetch');
      }
      return response;
    });
    await alice.client.signUp();
    await connect(alice);
    await link(alice, await Browser.start());
    expect(lost).toBe(2);
    expect(listsOnServer()).toBe(1);
  });

  it('takes the device off the list again if the answer cannot reach it any more', async () => {
    const alice = await open('alice', (send) => async (input, init) => {
      const url = urlOf(input);
      // Someone ends it at the last moment.
      if (init?.method === 'PUT' && url.endsWith('/answer')) {
        await send(url.replace('/answer', ''), { method: 'DELETE', headers: init.headers ?? {} });
      }
      return send(input, init);
    });
    await alice.client.signUp();
    await connect(alice);
    const browser = await Browser.start();
    const { first, second, number } = await meet(alice, browser);
    await first.approve(number);
    expect(await reach(first, 'failed')).toEqual({ name: 'failed', problem: 'ended' });
    expect(await reach(second, 'failed')).toEqual({ name: 'failed', problem: 'ended' });
    expect((await alice.client.ownDevices()).devices).toHaveLength(1);
    expect(listsOnServer()).toBe(1);
    const newest = db.prepare('SELECT body FROM device_lists ORDER BY number DESC').get();
    expect(devicesIn(newest as { body: string })).toBe(1);
  });

  it('sends the list again after a restart of the first device', async () => {
    const isList = (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'PUT' && urlOf(input).endsWith('/api/devices');
    const alice = await open(
      'alice',
      (send) => (input, init) =>
        isList(input, init) ? Promise.reject(new TypeError('Failed to fetch')) : send(input, init),
    );
    await alice.client.signUp();
    await connect(alice);
    const { first, number } = await meet(alice, await Browser.start());
    await first.approve(number);
    await eventually(async () => {
      expect(devicesIn((await firstAccount()).deviceList)).toBe(2);
    });
    expect(listsOnServer()).toBe(0);
    await alice.client.close();
    const again = await connect(await open('alice'));
    await eventually(() => {
      expect(listsOnServer()).toBe(1);
    });
    // The user sees that it never became ready, and can remove it.
    expect((await again.client.ownDevices()).devices[1]?.isReady).toBe(false);
    expect(await kinds(again.client)).not.toContain('device-list-wrong');
  });

  it.each(['number', 'joining'] as const)(
    'goes on after the page of the new device was closed at "%s"',
    async (moment) => {
      const alice = await online('alice');
      const browser = await Browser.start();
      const { first, second, number } = await meet(alice, browser);
      if (moment === 'joining') {
        browser.network = (send) => (input, init) =>
          urlOf(input).includes('/api/login')
            ? Promise.reject(new TypeError('Failed to fetch'))
            : send(input, init);
        await first.approve(number);
        await reach(second, 'joining');
      }
      second.close();
      browser.network = (send) => send;
      await browser.load();
      expect(await browser.client.hasAccount()).toBe(false);
      expect(await browser.client.isBeingLinked()).toBe(true);
      const resumed = browser.resume();
      if (moment === 'number') {
        expect(await reach(resumed, 'number')).toEqual({
          name: 'number',
          username: 'alice',
          number,
        });
        await first.approve(number);
      }
      await reach(resumed, 'linked');
      await reach(first, 'linked');
    },
  );

  it('ends if the server restarts, and a new code works', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    const { first, second } = await meet(alice, browser);
    const copy = openDatabase(':memory:');
    copy.deserialize(db.serialize());
    await replaceServer(copy, filesPath, LIMIT);
    expect(await reach(second, 'failed')).toEqual({ name: 'failed', problem: 'ended' });
    first.cancel();
    await browser.client.abandonLink();
    await eventually(() => {
      expect(alice.client.status).toBe('online');
    });
    await link(alice, browser);
  });

  it('can be cancelled on either device until the user agreed', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    const one = await meet(alice, browser);
    one.first.cancel();
    expect(one.first.step()).toEqual({ name: 'cancelled' });
    expect(await reach(one.second, 'failed')).toEqual({ name: 'failed', problem: 'ended' });

    await browser.client.abandonLink();
    expect(await browser.account()).toBeUndefined();
    const two = await meet(alice, browser);
    two.second.cancel();
    expect(two.second.step()).toEqual({ name: 'cancelled' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await two.first.approve(two.number);
    expect(await reach(two.first, 'failed')).toEqual({ name: 'failed', problem: 'ended' });
    expect(listsOnServer()).toBe(0);
    expect(await kinds(alice.client)).not.toContain('device-linked');
  });

  it('shows one code at a time, and a new one ends the old one', async () => {
    const alice = await online('alice');
    const { first, code } = await showCode(alice);
    await expect(alice.client.startLinking()).rejects.toThrow('already');
    first.cancel();
    await first.finished;
    const { code: next } = await showCode(alice);
    expect(next).not.toBe(code);
    const late = (await Browser.start()).enter(code);
    expect(await reach(late, 'failed')).toMatchObject({ problem: 'ended' });
  });

  it('lets two devices race for one code, and links only one', async () => {
    const alice = await online('alice');
    const { first, code } = await showCode(alice);
    const both = [(await Browser.start()).enter(code), (await Browser.start()).enter(code)];
    await eventually(() => {
      expect(both.map((one) => one.step().name).sort()).toEqual(['failed', 'number']);
    });
    const winner = both.find((one) => one.step().name === 'number');
    const step = winner?.step();
    await reach(first, 'compare');
    await first.approve(step?.name === 'number' ? step.number : '');
    await reach(first, 'linked');
    expect((await alice.client.ownDevices()).devices).toHaveLength(2);
  });

  it('is refused in a browser that has the account already', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    await link(alice, browser);
    const { first, code } = await showCode(alice);
    expect(await reach(browser.enter(code), 'failed')).toMatchObject({ problem: 'already_here' });
    expect(first.step().name).toBe('code');
    expect(await browser.client.hasAccount()).toBe(true);
  });
});

describe('removing a device', () => {
  it('while it is being linked ends everything on it', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    const { first, second, number } = await meet(alice, browser);
    browser.network = (send) => (input, init) =>
      urlOf(input).includes('/api/login')
        ? Promise.reject(new TypeError('Failed to fetch'))
        : send(input, init);
    await first.approve(number);
    await reach(second, 'joining');
    const { devices } = await alice.client.ownDevices();
    await alice.client.removeDevice(devices[1]?.id ?? '');
    browser.network = (send) => send;
    expect(await reach(second, 'failed')).toEqual({ name: 'failed', problem: 'removed' });
    expect(first.step().name).not.toBe('linked');
    expect(await browser.client.hasAccount()).toBe(false);
    expect((await alice.client.ownDevices()).devices).toHaveLength(1);
  });

  it('while another is being linked keeps that one', async () => {
    const alice = await online('alice');
    const [phone, tablet] = [await Browser.start(), await Browser.start()];
    await link(alice, phone);
    const phoneId = (await alice.client.ownDevices()).devices[1]?.id ?? '';
    const { first, second, number } = await meet(alice, tablet);
    await Promise.all([alice.client.removeDevice(phoneId), first.approve(number)]);
    await reach(first, 'linked');
    await reach(second, 'linked');
    const { devices } = await alice.client.ownDevices();
    expect(devices).toHaveLength(2);
    expect(devices.map(({ id }) => id)).not.toContain(phoneId);
  });

  it('logs it out at once, for good, and the device says so', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    await link(alice, browser);
    await connect(browser.user as TestUser);
    await alice.client.removeDevice((await alice.client.ownDevices()).devices[1]?.id ?? '');
    await eventually(() => {
      expect(browser.client.status).toBe('refused');
    });
    expect(await kinds(alice.client)).toContain('device-removed');
    await expect(browser.client.logIn()).rejects.toMatchObject({ code: 'unknown_device' });
  });

  it('is only for the first device', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    await link(alice, browser);
    const { devices } = await alice.client.ownDevices();
    await expect(browser.client.removeDevice(devices[0]?.id ?? '')).rejects.toThrow('first device');
    await expect(browser.client.startLinking()).rejects.toThrow('first device');
  });
});

describe('what others could try', () => {
  async function newKeys(username: string, account: SignedIdentity) {
    const [identityPair, signingPair] = await Promise.all([
      generateEcdhKeyPair(),
      generateSigningKeyPair(),
    ]);
    const identity = await createSignedIdentity(identityPair, signingPair);
    return {
      signingPair,
      identity,
      proof: await proveDevice(signingPair.privateKey, username, account.signingKey),
    };
  }
  const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
  const written = ({ identityKey, signingKey, identityKeySignature }: SignedIdentity) => ({
    identityKey: text(identityKey),
    identityKeySignature: text(identityKeySignature),
    signingKey: text(signingKey),
  });
  const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

  it('a device that did not agree to this account is refused', async () => {
    const alice = await online('alice');
    const { first, code } = await showCode(alice);
    const openLinkOf = await openLink(code);
    if (!openLinkOf) throw new Error('No link');
    const { identity } = await firstAccount();
    // Its proof is for somebody else, so its owner may not know about this.
    const { identity: device, proof } = await newKeys('mallory', identity);
    const request = { v: 1, device: written(device), proof: text(proof) };
    const { api } = (await Browser.start()).options;
    await api.putLinkMessage(
      openLinkOf.id,
      'request',
      await sealLinkMessage(openLinkOf, 'request', bytes(request)),
    );
    expect(await reach(first, 'failed')).toEqual({ name: 'failed', problem: 'not_genuine' });
    expect(listsOnServer()).toBe(0);
  });

  it('an answer that the account did not sign is refused by the new device', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    const { code, second } = await meet(alice, browser);
    const link = await openLink(code);
    if (!link) throw new Error('No link');
    const account = await firstAccount();
    const device = await browser.account();
    const mallory = await newKeys('alice', account.identity);
    const owner = { username: 'alice', identity: account.identity };
    const signed = await signDeviceList(mallory.signingPair.privateKey, owner, {
      number: 1,
      previous: null,
      at: Date.now(),
      devices: [
        {
          identity: account.identity,
          proof: await proveDevice(account.signingPrivateKey, 'alice', account.identity.signingKey),
          addedAt: 1,
        },
        {
          identity: device.identity,
          proof: await proveDevice(device.signingPrivateKey, 'alice', account.identity.signingKey),
          addedAt: 1,
        },
      ],
    });
    const answer = { v: 1, list: signed.body, signature: text(signed.signature) };
    await alice.api.putLinkMessage(
      link.id,
      'answer',
      await sealLinkMessage(link, 'answer', bytes(answer)),
    );
    expect(await reach(second, 'failed')).toEqual({ name: 'failed', problem: 'not_genuine' });
    expect((await browser.account()).deviceList).toBeUndefined();
  });

  it('a genuine list without the new device is refused', async () => {
    const alice = await online('alice');
    await link(alice, await Browser.start());
    const { code, second } = await meet(alice, await Browser.start());
    const opened = await openLink(code);
    const { deviceList } = await firstAccount();
    if (!opened || !deviceList) throw new Error('Missing');
    const answer = { v: 1, list: deviceList.body, signature: text(deviceList.signature) };
    await alice.api.putLinkMessage(
      opened.id,
      'answer',
      await sealLinkMessage(opened, 'answer', bytes(answer)),
    );
    expect(await reach(second, 'failed')).toEqual({ name: 'failed', problem: 'not_genuine' });
  });

  it('a "done" that the device did not sign is no success', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    const { first, code, number } = await meet(alice, browser);
    browser.network = offline;
    await first.approve(number);
    await reach(first, 'waiting');
    const opened = await openLink(code);
    if (!opened) throw new Error('No link');
    const done = { v: 1, signature: text(new Uint8Array(64)) };
    await (
      await Browser.start()
    ).options.api.putLinkMessage(
      opened.id,
      'done',
      await sealLinkMessage(opened, 'done', bytes(done)),
    );
    expect(await reach(first, 'failed')).toEqual({ name: 'failed', problem: 'not_confirmed' });
    expect(await kinds(alice.client)).not.toContain('device-linked');
  });

  it('the server cannot read or change what is in the mailbox', async () => {
    const alice = await online('alice');
    const { first, code } = await showCode(alice);
    const opened = await openLink(code);
    if (!opened) throw new Error('No link');
    const { api } = (await Browser.start()).options;
    const { message } = await api.linkMessage(opened.id, 'offer');
    if (!message) throw new Error('No offer');
    expect(Buffer.from(message).toString('latin1')).not.toContain('alice');
    expect(new TextDecoder().decode(await openLinkMessage(opened, 'offer', message))).toContain(
      'alice',
    );
    // It can only repeat the offer in the place of the request.
    await api.putLinkMessage(opened.id, 'request', message);
    expect(await reach(first, 'failed')).toEqual({ name: 'failed', problem: 'not_genuine' });
  });

  it('lists that are old, changed or not signed by the account raise an alarm', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    await link(alice, browser);
    const account = await firstAccount();
    const owner = { username: 'alice', identity: account.identity };
    const known = (await browser.account()).deviceList;
    if (!known) throw new Error('No list');
    const { number, devices } = await openDeviceList(owner, known);
    const mallory = await newKeys('alice', account.identity);

    const alarms = async () =>
      (await browser.client.securityEvents())
        .filter(({ kind }) => kind === 'device-list-wrong')
        .reduce((total, { count = 1 }) => total + count, 0);
    const attempt = async (list: SignedDeviceList) => {
      db.exec('DELETE FROM device_lists');
      putList('alice', list, numberOf(list));
      const before = await alarms();
      await browser.client.logIn();
      expect(await alarms()).toBe(before + 1);
      // Repeats are only counted once the user has seen the last one.
      await browser.client.markEventsSeen();
      expect((await browser.account()).deviceList).toEqual(known);
    };
    const next = { number: number + 1, previous: known, at: Date.now(), devices };
    await attempt(await signDeviceList(mallory.signingPair.privateKey, owner, next));
    // Really signed, but it does not follow the one we know.
    const other = { body: `${known.body} `, signature: known.signature };
    await attempt(
      await signDeviceList(account.signingPrivateKey, owner, { ...next, previous: other }),
    );
    // The same number twice.
    await attempt(
      await signDeviceList(account.signingPrivateKey, owner, {
        number,
        previous: other,
        at: 5,
        devices,
      }),
    );
  });

  it('a linked device never goes back to an older list, even a genuine one', async () => {
    const alice = await online('alice');
    const browser = await Browser.start();
    await link(alice, browser);
    const one = (await firstAccount()).deviceList;
    await link(alice, await Browser.start());
    const two = (await firstAccount()).deviceList;
    if (!one || !two) throw new Error('No list');
    await browser.client.logIn();
    expect((await browser.account()).deviceList).toEqual(two);
    expect(await kinds(browser.client)).not.toContain('device-list-wrong');

    // It would give the server the newer list again, sometimes before the other one looks.
    await alice.client.close();
    db.exec('DELETE FROM device_lists');
    putList('alice', one, numberOf(one));
    await browser.client.logIn();
    expect(await kinds(browser.client)).toContain('device-list-wrong');
    expect((await browser.account()).deviceList).toEqual(two);
  });

  it('the first device mends an old list, and reports one that it did not make', async () => {
    const alice = await online('alice');
    await link(alice, await Browser.start());
    const one = (await firstAccount()).deviceList;
    await link(alice, await Browser.start());
    const account = await firstAccount();
    const two = account.deviceList;
    if (!one || !two) throw new Error('No list');
    // As after a restored backup of the server.
    db.exec('DELETE FROM device_lists');
    putList('alice', one, numberOf(one));
    await alice.client.logIn();
    const saved = db.prepare('SELECT max(number) AS n FROM device_lists').get();
    expect(saved).toEqual({ n: numberOf(two) });
    expect(await kinds(alice.client)).not.toContain('device-list-wrong');

    const owner = { username: 'alice', identity: account.identity };
    const { devices } = await openDeviceList(owner, two);
    // Someone else has the account's key.
    const three = {
      number: numberOf(two) + 1,
      previous: two,
      at: Date.now(),
      devices: devices.slice(0, 1),
    };
    putList('alice', await signDeviceList(account.signingPrivateKey, owner, three), three.number);
    await alice.client.logIn();
    expect(await kinds(alice.client)).toContain('device-list-wrong');
    expect((await firstAccount()).deviceList).toEqual(two);
  });

  it('a second login with the keys of the first device is still reported', async () => {
    const alice = await online('alice');
    await link(alice, await Browser.start());
    const now = String(Date.now());
    db.exec(`INSERT INTO sessions
        (token_hash, id, user_id, created_at, last_used_at, expires_at, device_id)
      SELECT zeroblob(32), 'other', user_id, ${now}, ${now}, ${now} + 1000000, id
      FROM devices WHERE is_first = 1`);
    await alice.client.logIn();
    expect(await kinds(alice.client)).toContain('other-login');
  });
});

itPlain('asks for the passphrase, if there is one', async () => {
  const alice = await online('alice');
  await alice.client.setPassphrase('correct horse battery');
  await expect(alice.client.startLinking('wrong')).rejects.toMatchObject({
    name: 'WrongPassphraseError',
  });
  const linking = await alice.client.startLinking('correct horse battery');
  linkings.push(linking);
  await reach(linking, 'code');
});

it('IDs of devices follow from their keys', async () => {
  await online('alice');
  expect(await deviceIdOf((await firstAccount()).identity)).toMatch(/^[0-9a-f]{32}$/);
});
