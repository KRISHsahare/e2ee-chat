/** Message format 4, which names the devices. Format 3 is tested in message.test.ts. */
import { beforeAll, describe, expect, it } from 'vitest';
import { concatBytes } from './bytes.ts';
import { deviceIdOf, toHex } from './device-list.ts';
import { DecryptionError, InvalidMessageError, UnknownVersionError } from './errors.ts';
import { type SignedIdentity, acceptHandshake, startHandshake } from './handshake.ts';
import {
  type MessageContext,
  type SessionReference,
  openMessage,
  parseMessage,
  readUnverifiedHeader,
  sealMessage,
} from './message.ts';
import { type RatchetState, acceptRatchet, startRatchet } from './ratchet.ts';
import { createUser, everyBitFlip } from './test-helpers.ts';

type User = Awaited<ReturnType<typeof createUser>>;
let context: MessageContext;
let stranger: SignedIdentity;
let session: SessionReference;
let alice: RatchetState;
let bob: RatchetState;
let secrets: { ours: CryptoKey; theirs: CryptoKey };
let bobDevice: User;

beforeAll(async () => {
  const [aliceAccount, aliceDevice, bobAccount, other] = await Promise.all(
    Array.from({ length: 4 }, () => createUser()),
  );
  if (!aliceAccount || !aliceDevice || !bobAccount || !other) throw new Error('No users');
  bobDevice = await createUser();
  stranger = other.own.identity;
  context = {
    senderId: 'alice',
    recipientId: 'bob',
    sender: aliceAccount.own.identity,
    recipient: bobAccount.own.identity,
    devices: { sender: aliceDevice.own.identity, recipient: bobDevice.own.identity },
  };
  const started = await startHandshake(aliceDevice.own, bobDevice.bundle);
  const accepted = await acceptHandshake(bobDevice.own, bobDevice.prekeys, started.handshake);
  secrets = { ours: started.secret, theirs: accepted.secret };
  const { publicKey } = bobDevice.bundle.signedPrekey;
  alice = await startRatchet(started.secret, publicKey, 4);
  bob = await acceptRatchet(
    accepted.secret,
    { publicKey, privateKey: bobDevice.prekeys.signedPrekey },
    4,
  );
  session = { type: 'handshake', handshake: started.handshake };
});

const seal = async (text = 'hi', messageId?: Uint8Array<ArrayBuffer>) =>
  (await sealMessage(alice, context, session, text, messageId)).message;

it('goes from one device to another, and names both', async () => {
  const message = await seal('Hello');
  const { header, text } = await openMessage(bob, context, message);
  expect(text).toBe('Hello');
  expect(message[0]).toBe(4);
  expect(header.version).toBe(4);
  expect(header.devices).toEqual({
    sender: await deviceIdOf(context.devices?.sender ?? stranger),
    recipient: await deviceIdOf(context.devices?.recipient ?? stranger),
  });
});

it('puts the device IDs directly after the names', async () => {
  const message = await seal();
  const { header, headerBytes, iv, ciphertext } = parseMessage(message);
  const hex = toHex(message.slice(35, 67));
  expect(hex).toBe(`${header.devices?.sender ?? ''}${header.devices?.recipient ?? ''}`);
  expect(message[67]).toBe(1);
  expect(concatBytes(headerBytes, iv, ciphertext)).toEqual(message);
});

it('can have the same message ID in every copy', async () => {
  const id = crypto.getRandomValues(new Uint8Array(16));
  expect(readUnverifiedHeader(await seal('hi', id)).messageId).toEqual(id);
  await expect(seal('hi', new Uint8Array(15))).rejects.toThrow(RangeError);
});

describe('refuses', () => {
  it('any single changed bit', async () => {
    for (const changed of everyBitFlip(await seal())) {
      await expect(openMessage(bob, context, changed)).rejects.toThrow();
    }
  }, 20_000);

  it('any other key of a device or an account', async () => {
    const message = await seal();
    const { sender, recipient, devices } = context;
    if (!devices) throw new Error('No devices');
    const wrong = [
      { ...context, sender: { ...sender, signingKey: stranger.signingKey } },
      { ...context, recipient: { ...recipient, identityKey: stranger.identityKey } },
      { ...context, devices: { ...devices, sender: stranger } },
      { ...context, devices: { ...devices, recipient: stranger } },
      // The account in the place of the device, as if it had only one.
      { ...context, devices: { ...devices, sender } },
    ];
    for (const one of wrong) {
      await expect(openMessage(bob, one, message)).rejects.toThrow(DecryptionError);
    }
  });

  it('a message of one format where the other is expected', async () => {
    const { devices: _, ...withoutDevices } = context;
    await expect(openMessage(bob, withoutDevices, await seal())).rejects.toThrow(DecryptionError);
    const old = (await sealMessage(alice, withoutDevices, session, 'hi')).message;
    expect(old[0]).toBe(3);
    await expect(openMessage(bob, context, old)).rejects.toThrow(DecryptionError);
  });

  it('keys from the same handshake for the other format', async () => {
    const { publicKey } = bobDevice.bundle.signedPrekey;
    const pair = { publicKey, privateKey: bobDevice.prekeys.signedPrekey };
    const asFormat3 = await acceptRatchet(secrets.theirs, pair);
    await expect(openMessage(asFormat3, context, await seal())).rejects.toThrow(DecryptionError);
  });

  it('a version it does not know, in a way that can be told from damage', async () => {
    const message = await seal();
    for (const version of [5, 255]) {
      message[0] = version;
      await expect(openMessage(bob, context, message)).rejects.toThrow(UnknownVersionError);
    }
    // Versions from before are not coming back.
    for (const version of [0, 1, 2]) {
      message[0] = version;
      const error: unknown = await openMessage(bob, context, message).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(InvalidMessageError);
      expect(error).not.toBeInstanceOf(UnknownVersionError);
    }
  });
});
