import { describe, expect, it } from 'vitest';
import { decrypt, encrypt } from './aes-gcm.ts';
import { utf8 } from './bytes.ts';
import { DecryptionError } from './errors.ts';
import {
  KEY_LABELS,
  deriveEncryptionKey,
  deriveSharedSecret,
  hkdfAesKey,
} from './key-derivation.ts';
import { generateEcdhKeyPair } from './keys.ts';
import { hex, importAesKey, newSharedSecret } from './test-helpers.ts';

const noAad = new Uint8Array();

// Keys cannot be exported to compare them, so equality is shown by what they can decrypt.
async function sameKey(a: CryptoKey, b: CryptoKey): Promise<boolean> {
  const text = utf8('test');
  try {
    const decrypted = await decrypt(b, await encrypt(a, text, noAad), noAad);
    expect(decrypted).toEqual(text);
    return true;
  } catch (error) {
    expect(error).toBeInstanceOf(DecryptionError);
    return false;
  }
}

describe('key agreement', () => {
  it('gives Alice and Bob the same key, and Eve a different one', async () => {
    const [alice, bob, eve] = await Promise.all([
      generateEcdhKeyPair(),
      generateEcdhKeyPair(),
      generateEcdhKeyPair(),
    ]);
    const derive = async (privateKey: CryptoKey, publicKey: CryptoKey) =>
      deriveEncryptionKey(await deriveSharedSecret(privateKey, publicKey), 'messageEncryption');

    const aliceKey = await derive(alice.privateKey, bob.publicKey);
    const bobKey = await derive(bob.privateKey, alice.publicKey);
    expect(await sameKey(aliceKey, bobKey)).toBe(true);

    // Eve knows both public keys, but only her own private key.
    expect(await sameKey(aliceKey, await derive(eve.privateKey, alice.publicKey))).toBe(false);
    expect(await sameKey(aliceKey, await derive(eve.privateKey, bob.publicKey))).toBe(false);
  });

  it('gives a different key for each purpose', async () => {
    const secret = await newSharedSecret();
    const messageKey = await deriveEncryptionKey(secret, 'messageEncryption');
    const attachmentKey = await deriveEncryptionKey(secret, 'attachmentEncryption');
    expect(await sameKey(messageKey, attachmentKey)).toBe(false);

    const labels = Object.values(KEY_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('never exposes the shared secret or uses it to encrypt', async () => {
    const secret = await newSharedSecret();
    expect(secret.extractable).toBe(false);
    expect(secret.usages).toEqual(['deriveKey']);
    await expect(encrypt(secret, utf8('x'), noAad)).rejects.toThrow();
    expect((await deriveEncryptionKey(secret, 'messageEncryption')).extractable).toBe(false);
  });
});

// RFC 5869, appendix A, test cases 1 to 3 (the SHA-256 cases).
describe('HKDF-SHA-256 test vectors from RFC 5869', () => {
  const range = (from: number, to: number) =>
    Uint8Array.from({ length: to - from + 1 }, (_, i) => from + i);

  it.each([
    {
      name: 'case 1: basic',
      ikm: hex('0b'.repeat(22)),
      salt: range(0x00, 0x0c),
      info: range(0xf0, 0xf9),
      okm: hex(
        '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865',
      ),
    },
    {
      name: 'case 2: longer inputs and output',
      ikm: range(0x00, 0x4f),
      salt: range(0x60, 0xaf),
      info: range(0xb0, 0xff),
      okm: hex(
        'b11e398dc80327a1c8e7f78c596a49344f012eda2d4efad8a050cc4c19afa97c' +
          '59045a99cac7827271cb41c65e590e09da3275600c2f09b8367793a9aca3db71' +
          'cc30c58179ec3e87c14c01d5c1f3434f1d87',
      ),
    },
    {
      name: 'case 3: empty salt and info',
      ikm: hex('0b'.repeat(22)),
      salt: hex(''),
      info: hex(''),
      okm: hex(
        '8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8',
      ),
    },
  ])('$name', async ({ ikm, salt, info, okm }) => {
    const secret = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, [
      'deriveKey',
      'deriveBits',
    ]);

    // The platform's HKDF produces the full published output.
    const bits = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt, info },
      secret,
      okm.length * 8,
    );
    expect(new Uint8Array(bits)).toEqual(okm);

    // Our function produces its first 32 bytes as an AES key.
    const expected = await importAesKey(okm.slice(0, 32));
    expect(await sameKey(await hkdfAesKey(secret, salt, info), expected)).toBe(true);
  });
});
