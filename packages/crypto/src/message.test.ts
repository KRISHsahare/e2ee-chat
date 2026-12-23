import { beforeAll, describe, expect, it } from 'vitest';
import { concatBytes } from './bytes.ts';
import { DecryptionError, InvalidMessageError } from './errors.ts';
import { deriveEncryptionKey } from './key-derivation.ts';
import { PROTOCOL_VERSION, openMessage, parseMessage, sealMessage } from './message.ts';
import { everyBitFlip, newSharedSecret } from './test-helpers.ts';

const aliceToBob = { senderId: 'alice', recipientId: 'bob' };
let key: CryptoKey;

beforeAll(async () => {
  key = await deriveEncryptionKey(await newSharedSecret(), 'messageEncryption');
});

it.each(['Hello Bob', '', 'Olá 👋 你好', '\uFEFFstarts with a BOM'])(
  'seals and opens %j',
  async (text) => {
    const before = Date.now();
    const { header, text: opened } = await openMessage(
      key,
      aliceToBob,
      await sealMessage(key, aliceToBob, text),
    );
    expect(opened).toBe(text);
    expect(header).toMatchObject({ ...aliceToBob, version: PROTOCOL_VERSION });
    expect(header.sentAt).toBeGreaterThanOrEqual(before);
    expect(header.sentAt).toBeLessThanOrEqual(Date.now());
  },
);

it('follows the documented byte layout', async () => {
  const message = await sealMessage(key, aliceToBob, 'hi');
  const { header, headerBytes, iv, ciphertext } = parseMessage(message);
  expect(message[0]).toBe(1);
  expect(message.slice(1, 17)).toEqual(header.messageId);
  expect(message[25]).toBe(5);
  expect(new TextDecoder().decode(message.slice(26, 31))).toBe('alice');
  expect(message[31]).toBe(3);
  expect(new TextDecoder().decode(message.slice(32, 35))).toBe('bob');
  expect(message.slice(35, 47)).toEqual(iv);
  expect(message.slice(47)).toEqual(ciphertext);
  expect(ciphertext).toHaveLength(2 + 16);
  expect(concatBytes(headerBytes, iv, ciphertext)).toEqual(message);
});

it('gives different output when sealing the same text twice', async () => {
  const first = parseMessage(await sealMessage(key, aliceToBob, 'same'));
  const second = parseMessage(await sealMessage(key, aliceToBob, 'same'));
  expect(first.iv).not.toEqual(second.iv);
  expect(first.ciphertext).not.toEqual(second.ciphertext);
  expect(first.header.messageId).not.toEqual(second.header.messageId);
});

describe('rejects', () => {
  it('any single changed bit in the whole message', async () => {
    const message = await sealMessage(key, aliceToBob, 'hi');
    for (const changed of everyBitFlip(message)) {
      const error: unknown = await openMessage(key, aliceToBob, changed).catch((e: unknown) => e);
      expect(
        error instanceof DecryptionError || error instanceof InvalidMessageError,
        `unexpected result: ${String(error)}`,
      ).toBe(true);
    }
  });

  it('a message cut short at any point', async () => {
    const message = await sealMessage(key, aliceToBob, 'hi');
    for (let length = 0; length < message.length; length++) {
      await expect(openMessage(key, aliceToBob, message.slice(0, length))).rejects.toThrow();
    }
  });

  it('an unknown version', async () => {
    const message = await sealMessage(key, aliceToBob, 'hi');
    message[0] = 2;
    await expect(openMessage(key, aliceToBob, message)).rejects.toThrow(
      new InvalidMessageError('Unsupported message version: 2'),
    );
  });

  it("Alice's own message reflected back as if Bob sent it", async () => {
    const message = await sealMessage(key, aliceToBob, 'hi');
    const bobToAlice = { senderId: 'bob', recipientId: 'alice' };
    await expect(openMessage(key, bobToAlice, message)).rejects.toThrow(DecryptionError);
  });

  it('user IDs that cannot be encoded safely', async () => {
    for (const senderId of ['', 'x'.repeat(256), '\uD800']) {
      await expect(sealMessage(key, { senderId, recipientId: 'bob' }, 'hi')).rejects.toThrow(
        RangeError,
      );
    }
  });
});
