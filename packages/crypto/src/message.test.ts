import { beforeAll, describe, expect, it } from 'vitest';
import { encrypt } from './aes-gcm.ts';
import { concatBytes } from './bytes.ts';
import { DecryptionError, InvalidMessageError } from './errors.ts';
import { deriveEncryptionKey } from './key-derivation.ts';
import {
  type MessageContext,
  PROTOCOL_VERSION,
  type SessionReference,
  openMessage,
  parseMessage,
  readUnverifiedHeader,
  sealMessage,
} from './message.ts';
import { createUser, everyBitFlip, newSharedSecret } from './test-helpers.ts';

const sessionId = Uint8Array.from({ length: 16 }, (_, i) => i);
const session: SessionReference = { type: 'session', sessionId };
let key: CryptoKey;
let aliceToBob: MessageContext;
let handshake: Extract<SessionReference, { type: 'handshake' }>;

beforeAll(async () => {
  key = await deriveEncryptionKey(await newSharedSecret(), 'messageEncryption');
  const [alice, bob] = await Promise.all([createUser(), createUser()]);
  aliceToBob = {
    senderId: 'alice',
    recipientId: 'bob',
    sender: alice.own.identity,
    recipient: bob.own.identity,
  };
  handshake = {
    type: 'handshake',
    handshake: {
      identity: alice.own.identity,
      ephemeralKey: bob.bundle.signedPrekey.publicKey,
      signedPrekeyId: 1,
      oneTimePrekeyId: 0xffffffff,
    },
  };
});

it.each(['Hello Bob', '', 'Olá 👋 你好', '\uFEFFstarts with a BOM'])(
  'seals and opens %j',
  async (text) => {
    const before = Date.now();
    const sealed = await sealMessage(key, aliceToBob, session, text);
    const { header, text: opened } = await openMessage(key, aliceToBob, sealed);
    expect(opened).toBe(text);
    expect(header).toMatchObject({
      senderId: 'alice',
      recipientId: 'bob',
      version: PROTOCOL_VERSION,
      session,
    });
    expect(header.sentAt).toBeGreaterThanOrEqual(before);
    expect(header.sentAt).toBeLessThanOrEqual(Date.now());
  },
);

it('carries a handshake, with and without a one-time prekey', async () => {
  for (const oneTimePrekeyId of [0, 0xffffffff, null]) {
    const reference = {
      ...handshake,
      handshake: { ...handshake.handshake, oneTimePrekeyId },
    };
    const sealed = await sealMessage(key, aliceToBob, reference, 'hi');
    expect(readUnverifiedHeader(sealed).session).toEqual(reference);
    expect((await openMessage(key, aliceToBob, sealed)).header.session).toEqual(reference);
  }
});

it('follows the documented byte layout', async () => {
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  const message = await sealMessage(key, aliceToBob, session, 'hi');
  const { header, headerBytes, iv, ciphertext } = parseMessage(message);
  expect(message[0]).toBe(2);
  expect(message.slice(1, 17)).toEqual(header.messageId);
  expect(message[25]).toBe(5);
  expect(decode(message.slice(26, 31))).toBe('alice');
  expect(message[31]).toBe(3);
  expect(decode(message.slice(32, 35))).toBe('bob');
  expect(message[35]).toBe(2);
  expect(message.slice(36, 52)).toEqual(sessionId);
  expect(message.slice(52, 64)).toEqual(iv);
  expect(message.slice(64)).toEqual(ciphertext);
  expect(ciphertext).toHaveLength(2 + 16);
  expect(concatBytes(headerBytes, iv, ciphertext)).toEqual(message);
});

it('gives different output when sealing the same text twice', async () => {
  const first = parseMessage(await sealMessage(key, aliceToBob, session, 'same'));
  const second = parseMessage(await sealMessage(key, aliceToBob, session, 'same'));
  expect(first.iv).not.toEqual(second.iv);
  expect(first.ciphertext).not.toEqual(second.ciphertext);
  expect(first.header.messageId).not.toEqual(second.header.messageId);
});

describe('rejects', () => {
  it.each(['session', 'handshake'] as const)(
    'any single changed bit in a whole %s message',
    async (type) => {
      const reference = type === 'session' ? session : handshake;
      const message = await sealMessage(key, aliceToBob, reference, 'hi');
      for (const changed of everyBitFlip(message)) {
        const error: unknown = await openMessage(key, aliceToBob, changed).catch((e: unknown) => e);
        expect(
          error instanceof DecryptionError || error instanceof InvalidMessageError,
          `unexpected result: ${String(error)}`,
        ).toBe(true);
      }
    },
  );

  it('a message cut short at any point', async () => {
    const message = await sealMessage(key, aliceToBob, handshake, 'hi');
    for (let length = 0; length < message.length; length++) {
      await expect(openMessage(key, aliceToBob, message.slice(0, length))).rejects.toThrow();
    }
  });

  it('any different identity key on either side', async () => {
    const message = await sealMessage(key, aliceToBob, session, 'hi');
    const other = (await createUser()).own.identity;
    for (const person of ['sender', 'recipient'] as const) {
      for (const name of ['identityKey', 'signingKey'] as const) {
        const context = {
          ...aliceToBob,
          [person]: { ...aliceToBob[person], [name]: other[name] },
        };
        await expect(openMessage(key, context, message)).rejects.toThrow(DecryptionError);
      }
    }
  });

  it.each([1, 3])('version %i', async (version) => {
    const message = await sealMessage(key, aliceToBob, session, 'hi');
    message[0] = version;
    await expect(openMessage(key, aliceToBob, message)).rejects.toThrow(
      new InvalidMessageError(`Unsupported message version: ${String(version)}`),
    );
  });

  it("Alice's own message reflected back as if Bob sent it", async () => {
    const message = await sealMessage(key, aliceToBob, session, 'hi');
    const bobToAlice = {
      senderId: 'bob',
      recipientId: 'alice',
      sender: aliceToBob.recipient,
      recipient: aliceToBob.sender,
    };
    await expect(openMessage(key, bobToAlice, message)).rejects.toThrow(DecryptionError);
    // The names are checked too, even if the keys are the expected ones.
    const wrongNames = { ...aliceToBob, senderId: 'bob', recipientId: 'alice' };
    await expect(openMessage(key, wrongNames, message)).rejects.toThrow(DecryptionError);
  });

  it('text that is not valid UTF-8, even from the right sender', async () => {
    const { headerBytes } = parseMessage(await sealMessage(key, aliceToBob, session, 'hi'));
    const { sender, recipient } = aliceToBob;
    const aad = concatBytes(
      headerBytes,
      sender.identityKey,
      sender.signingKey,
      recipient.identityKey,
      recipient.signingKey,
    );
    const { iv, ciphertext } = await encrypt(key, new Uint8Array([0xff]), aad);
    await expect(
      openMessage(key, aliceToBob, concatBytes(headerBytes, iv, ciphertext)),
    ).rejects.toThrow(InvalidMessageError);
  });

  it('user IDs that cannot be encoded safely', async () => {
    for (const senderId of ['', 'x'.repeat(256), '\uD800']) {
      await expect(sealMessage(key, { ...aliceToBob, senderId }, session, 'hi')).rejects.toThrow(
        RangeError,
      );
    }
  });
});
