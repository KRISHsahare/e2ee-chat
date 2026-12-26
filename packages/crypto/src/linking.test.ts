import { beforeAll, describe, expect, it } from 'vitest';
import { utf8 } from './bytes.ts';
import {
  type ListedDevice,
  type SignedDeviceList,
  deviceIdOf,
  deviceListHash,
  openDeviceList,
  proveDevice,
  signDeviceList,
} from './device-list.ts';
import { DecryptionError, InvalidMessageError, InvalidSignatureError } from './errors.ts';
import { type SignedIdentity, createSignedIdentity } from './handshake.ts';
import { generateEcdhKeyPair, generateSigningKeyPair } from './keys.ts';
import {
  type LinkMessage,
  comparisonNumber,
  createLinkCode,
  openLink,
  openLinkMessage,
  sealLinkMessage,
} from './linking.ts';

interface Keys {
  identity: SignedIdentity;
  privateKey: CryptoKey;
}

async function newKeys(): Promise<Keys> {
  const [ecdh, signing] = [await generateEcdhKeyPair(), await generateSigningKeyPair()];
  return { identity: await createSignedIdentity(ecdh, signing), privateKey: signing.privateKey };
}

let first: Keys;
let second: Keys;
let stranger: Keys;
let owner: { username: string; identity: SignedIdentity };

async function entry(keys: Keys, account = first, username = 'alice'): Promise<ListedDevice> {
  return {
    identity: keys.identity,
    proof: await proveDevice(keys.privateKey, username, account.identity.signingKey),
    addedAt: 1000,
  };
}

beforeAll(async () => {
  [first, second, stranger] = [await newKeys(), await newKeys(), await newKeys()];
  owner = { username: 'alice', identity: first.identity };
});

describe('the signed device list', () => {
  const listOf = async (...keys: Keys[]) =>
    signDeviceList(first.privateKey, owner, {
      number: 1,
      previous: null,
      at: 5000,
      devices: await Promise.all(keys.map((one) => entry(one))),
    });

  it('comes back as it was signed, with an ID for each device', async () => {
    const list = await openDeviceList(owner, await listOf(first, second));
    expect(list).toMatchObject({ number: 1, previous: null, at: 5000 });
    expect(list.devices.map(({ id }) => id)).toEqual([
      await deviceIdOf(first.identity),
      await deviceIdOf(second.identity),
    ]);
    expect(list.devices[1]?.identity).toEqual(second.identity);
  });

  it('refers to the list before', async () => {
    const before = await listOf(first);
    const next = await signDeviceList(first.privateKey, owner, {
      number: 2,
      previous: before,
      at: 6000,
      devices: [await entry(first)],
    });
    expect((await openDeviceList(owner, next)).previous).toEqual(await deviceListHash(before.body));
  });

  it('is refused if it was not signed by the account', async () => {
    const { body } = await listOf(first);
    const { signature } = await signDeviceList(stranger.privateKey, owner, {
      number: 1,
      previous: null,
      at: 5000,
      devices: [await entry(first)],
    });
    await expect(openDeviceList(owner, { body, signature })).rejects.toThrow(InvalidSignatureError);
  });

  it('is refused for another name or another account', async () => {
    const list = await listOf(first);
    await expect(openDeviceList({ ...owner, username: 'bob' }, list)).rejects.toThrow(
      InvalidMessageError,
    );
    await expect(
      openDeviceList({ username: 'alice', identity: stranger.identity }, list),
    ).rejects.toThrow(InvalidMessageError);
  });

  it('is refused if a device did not agree to belong to this account', async () => {
    for (const wrong of [
      await entry(second, stranger),
      await entry(second, first, 'bob'),
      { ...(await entry(second)), proof: (await entry(stranger)).proof },
    ]) {
      const list = await signDeviceList(first.privateKey, owner, {
        number: 1,
        previous: null,
        at: 5000,
        devices: [await entry(first), wrong],
      });
      await expect(openDeviceList(owner, list)).rejects.toThrow(InvalidSignatureError);
    }
  });

  it('is refused without the first device, and with one twice', async () => {
    await expect(openDeviceList(owner, await listOf(second))).rejects.toThrow(InvalidMessageError);
    const twice = await listOf(first, second, second);
    await expect(openDeviceList(owner, twice)).rejects.toThrow(InvalidMessageError);
  });

  it('is refused with more, fewer or other fields, even with a genuine signature', async () => {
    const genuine = JSON.parse((await listOf(first)).body) as Record<string, unknown>;
    const { recovery: _, ...withoutField } = genuine;
    const devices = genuine['devices'] as Record<string, unknown>[];
    const bodies = [
      JSON.stringify({ ...genuine, account2: genuine['account'] }),
      JSON.stringify(withoutField),
      JSON.stringify({ ...genuine, v: 2 }),
      JSON.stringify({ ...genuine, number: 2 }),
      JSON.stringify({ ...genuine, number: 0 }),
      JSON.stringify({ ...genuine, recovery: 'AAAA' }),
      JSON.stringify({ ...genuine, devices: [{ ...devices[0], name: 'Laptop' }] }),
      JSON.stringify({ ...genuine, devices: [{ ...devices[0], id: '0'.repeat(32) }] }),
      JSON.stringify(genuine, null, 1),
      JSON.stringify(genuine).replace('"v":1', '"v":1,"number":1'),
      'null',
      '',
    ];
    for (const body of bodies) {
      const signature = await signBody(body);
      await expect(openDeviceList(owner, { body, signature }), body).rejects.toThrow(
        InvalidMessageError,
      );
    }
    const body = JSON.stringify(genuine);
    await openDeviceList(owner, { body, signature: await signBody(body) });
  });

  async function signBody(body: string): Promise<SignedDeviceList['signature']> {
    const { sign } = await import('./signatures.ts');
    return sign(first.privateKey, 'deviceList', utf8(body));
  }
});

describe('the linking code', () => {
  it('is random, and forgives how it is typed', async () => {
    const [a, b] = [createLinkCode(), createLinkCode()];
    expect(a).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(a).not.toBe(b);
    const typed = await openLink(` ${a.toLowerCase().replaceAll('-', ' ')} `);
    expect(typed?.id).toBe((await openLink(a))?.id);
    expect(typed?.id).toMatch(/^[0-9a-f]{32}$/);
    expect(typed?.id).not.toBe((await openLink(b))?.id);
    expect(await openLink(a.slice(1))).toBeUndefined();
  });

  it('opens messages only in their own place and with the same code', async () => {
    const code = createLinkCode();
    const [link, same, other] = await Promise.all(
      [code, code, createLinkCode()].map(async (one) => {
        const opened = await openLink(one);
        if (!opened) throw new Error('Not a code');
        return opened;
      }),
    );
    if (!link || !same || !other) throw new Error('No links');
    const kinds: LinkMessage[] = ['offer', 'request', 'answer', 'done'];
    for (const kind of kinds) {
      const sealed = await sealLinkMessage(link, kind, utf8('hello'));
      expect(await openLinkMessage(same, kind, sealed)).toEqual(utf8('hello'));
      await expect(openLinkMessage(other, kind, sealed)).rejects.toThrow(DecryptionError);
      for (const wrong of kinds.filter((one) => one !== kind)) {
        await expect(openLinkMessage(same, wrong, sealed)).rejects.toThrow(DecryptionError);
      }
      sealed[sealed.length - 1] = (sealed.at(-1) ?? 0) ^ 1;
      await expect(openLinkMessage(same, kind, sealed)).rejects.toThrow(DecryptionError);
      await expect(openLinkMessage(same, kind, new Uint8Array(3))).rejects.toThrow(DecryptionError);
    }
  });

  it('keeps its keys inside the browser', async () => {
    const link = await openLink(createLinkCode());
    for (const key of [link?.fromFirst, link?.fromNew]) {
      if (!key) throw new Error('No key');
      await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
    }
  });
});

describe('the number to compare', () => {
  it('has 20 digits, and changes with every key and the code', async () => {
    const id = '0'.repeat(32);
    const number = await comparisonNumber(id, first.identity, second.identity);
    expect(number).toMatch(/^\d{20}$/);
    expect(await comparisonNumber(id, first.identity, second.identity)).toBe(number);
    const others = await Promise.all([
      comparisonNumber(`1${id.slice(1)}`, first.identity, second.identity),
      comparisonNumber(id, stranger.identity, second.identity),
      comparisonNumber(id, first.identity, stranger.identity),
      comparisonNumber(id, second.identity, first.identity),
      comparisonNumber(id, first.identity, {
        ...second.identity,
        identityKey: stranger.identity.identityKey,
      }),
      comparisonNumber(id, first.identity, {
        ...second.identity,
        signingKey: stranger.identity.signingKey,
      }),
    ]);
    expect(new Set([number, ...others]).size).toBe(7);
  });
});
