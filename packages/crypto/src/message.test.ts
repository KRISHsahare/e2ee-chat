import { beforeAll, describe, expect, it } from 'vitest';
import { encrypt } from './aes-gcm.ts';
import { concatBytes } from './bytes.ts';
import { DecryptionError, InvalidMessageError, InvalidPublicKeyError } from './errors.ts';
import {
  type MessageContext,
  PROTOCOL_VERSION,
  type SessionReference,
  openMessage,
  parseMessage,
  readUnverifiedHeader,
  sealMessage,
} from './message.ts';
import { type RatchetState, acceptRatchet, nextSendingKey, startRatchet } from './ratchet.ts';
import { createUser, everyBitFlip, newSharedSecret, seededRandom } from './test-helpers.ts';

const sessionId = Uint8Array.from({ length: 16 }, (_, i) => i);
const session: SessionReference = { type: 'session', sessionId };
/** Alice can send, and Bob has not received anything yet. */
let alice: RatchetState;
let bob: RatchetState;
let aliceToBob: MessageContext;
let handshake: Extract<SessionReference, { type: 'handshake' }>;

beforeAll(async () => {
  const [aliceUser, bobUser] = await Promise.all([createUser(), createUser()]);
  const secret = await newSharedSecret();
  const { publicKey } = bobUser.bundle.signedPrekey;
  alice = await startRatchet(secret, publicKey);
  bob = await acceptRatchet(secret, { publicKey, privateKey: bobUser.prekeys.signedPrekey });
  aliceToBob = {
    senderId: 'alice',
    recipientId: 'bob',
    sender: aliceUser.own.identity,
    recipient: bobUser.own.identity,
  };
  handshake = {
    type: 'handshake',
    handshake: {
      identity: aliceUser.own.identity,
      ephemeralKey: publicKey,
      signedPrekeyId: 1,
      oneTimePrekeyId: 0xffffffff,
    },
  };
});

/** Always seals with the same state, so every message is the first of its chain. */
const seal = async (reference: SessionReference, text: string) =>
  (await sealMessage(alice, aliceToBob, reference, text)).message;

it.each(['Hello Bob', '', 'Olá 👋 你好', '\uFEFFstarts with a BOM'])(
  'seals and opens %j',
  async (text) => {
    const before = Date.now();
    const sealed = await seal(session, text);
    const { header, text: opened } = await openMessage(bob, aliceToBob, sealed);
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
    const sealed = await seal(reference, 'hi');
    expect(readUnverifiedHeader(sealed).session).toEqual(reference);
    expect((await openMessage(bob, aliceToBob, sealed)).header.session).toEqual(reference);
  }
});

it('follows the documented byte layout', async () => {
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  const message = await seal(session, 'hi');
  const { header, headerBytes, iv, ciphertext } = parseMessage(message);
  expect(message[0]).toBe(3);
  expect(message.slice(1, 17)).toEqual(header.messageId);
  expect(message[25]).toBe(5);
  expect(decode(message.slice(26, 31))).toBe('alice');
  expect(message[31]).toBe(3);
  expect(decode(message.slice(32, 35))).toBe('bob');
  expect(message[35]).toBe(2);
  expect(message.slice(36, 52)).toEqual(sessionId);
  expect(message.slice(52, 117)).toEqual(alice.ownKeyPair.publicKey);
  expect(message.slice(117, 125)).toEqual(new Uint8Array(8)); // Both counters are 0.
  expect(message.slice(125, 137)).toEqual(iv);
  expect(message.slice(137)).toEqual(ciphertext);
  expect(ciphertext).toHaveLength(2 + 16);
  expect(concatBytes(headerBytes, iv, ciphertext)).toEqual(message);
});

it('gives different output when sealing the same text twice', async () => {
  const first = parseMessage(await seal(session, 'same'));
  const second = parseMessage(await seal(session, 'same'));
  expect(first.iv).not.toEqual(second.iv);
  expect(first.ciphertext).not.toEqual(second.ciphertext);
  expect(first.header.messageId).not.toEqual(second.header.messageId);
});

describe('rejects', () => {
  it.each(['session', 'handshake'] as const)(
    'any single changed bit in a whole %s message',
    async (type) => {
      const reference = type === 'session' ? session : handshake;
      const message = await seal(reference, 'hi');
      for (const changed of everyBitFlip(message)) {
        const error: unknown = await openMessage(bob, aliceToBob, changed).catch((e: unknown) => e);
        expect(
          [DecryptionError, InvalidMessageError, InvalidPublicKeyError].some(
            (type) => error instanceof type,
          ),
          `unexpected result: ${String(error)}`,
        ).toBe(true);
      }
    },
    20_000, // Thousands of messages, while other tests keep the computer busy.
  );

  it('a message cut short at any point', async () => {
    const message = await seal(handshake, 'hi');
    for (let length = 0; length < message.length; length++) {
      await expect(openMessage(bob, aliceToBob, message.slice(0, length))).rejects.toThrow();
    }
  });

  it('random bytes and random changes, without any other error', async () => {
    const random = seededRandom(1);
    const byte = () => Math.floor(random() * 256);
    const genuine = [await seal(session, 'Hello'), await seal(handshake, 'Hello')];
    for (let round = 0; round < 5000; round++) {
      const start = genuine[round % 3] ?? Uint8Array.from({ length: byte() }, byte);
      const message = start.slice(0, Math.ceil(random() * start.length));
      for (let change = byte() % 4; change > 0; change--) {
        message[Math.floor(random() * message.length)] = byte();
      }
      try {
        parseMessage(message);
      } catch (error) {
        expect(error, `round ${String(round)}`).toBeInstanceOf(InvalidMessageError);
      }
    }
  });

  it('any different identity key on either side', async () => {
    const message = await seal(session, 'hi');
    const other = (await createUser()).own.identity;
    for (const person of ['sender', 'recipient'] as const) {
      for (const name of ['identityKey', 'signingKey'] as const) {
        const context = {
          ...aliceToBob,
          [person]: { ...aliceToBob[person], [name]: other[name] },
        };
        await expect(openMessage(bob, context, message)).rejects.toThrow(DecryptionError);
      }
    }
  });

  it.each([1, 2, 4])('version %i', async (version) => {
    const message = await seal(session, 'hi');
    message[0] = version;
    await expect(openMessage(bob, aliceToBob, message)).rejects.toThrow(
      new InvalidMessageError(`Unsupported message version: ${String(version)}`),
    );
  });

  it("Alice's own message reflected back as if Bob sent it", async () => {
    const message = await seal(session, 'hi');
    const bobToAlice = {
      senderId: 'bob',
      recipientId: 'alice',
      sender: aliceToBob.recipient,
      recipient: aliceToBob.sender,
    };
    await expect(openMessage(bob, bobToAlice, message)).rejects.toThrow(DecryptionError);
    // The names are checked too, even if the keys are the expected ones.
    const wrongNames = { ...aliceToBob, senderId: 'bob', recipientId: 'alice' };
    await expect(openMessage(bob, wrongNames, message)).rejects.toThrow(DecryptionError);
  });

  it('text that is not valid UTF-8, even from the right sender', async () => {
    const { headerBytes } = parseMessage(await seal(session, 'hi'));
    const { sender, recipient } = aliceToBob;
    const aad = concatBytes(
      headerBytes,
      sender.identityKey,
      sender.signingKey,
      recipient.identityKey,
      recipient.signingKey,
    );
    const { iv, ciphertext } = await encrypt(
      (await nextSendingKey(alice)).messageKey,
      new Uint8Array([0xff]),
      aad,
    );
    await expect(
      openMessage(bob, aliceToBob, concatBytes(headerBytes, iv, ciphertext)),
    ).rejects.toThrow(InvalidMessageError);
  });

  it('user IDs that cannot be encoded safely', async () => {
    for (const senderId of ['', 'x'.repeat(256), '\uD800']) {
      await expect(sealMessage(alice, { ...aliceToBob, senderId }, session, 'hi')).rejects.toThrow(
        RangeError,
      );
    }
  });
});
