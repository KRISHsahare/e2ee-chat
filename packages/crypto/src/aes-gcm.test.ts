import { afterEach, describe, expect, it, vi } from 'vitest';
import { IV_BYTES, TAG_BYTES, decrypt, encrypt } from './aes-gcm.ts';
import { type Bytes, concatBytes, utf8 } from './bytes.ts';
import { DecryptionError } from './errors.ts';
import { everyBitFlip, hex, importAesKey } from './test-helpers.ts';

const newKey = () => importAesKey(crypto.getRandomValues(new Uint8Array(32)));
const plaintext = utf8('hello');
const aad = utf8('header');

afterEach(() => {
  vi.restoreAllMocks();
});

// McGrew and Viega, "The Galois/Counter Mode of Operation", AES-256 test cases with 96-bit IVs.
describe('AES-256-GCM published test vectors', () => {
  const zeroKey = '00'.repeat(32);
  const zeroIv = '00'.repeat(12);
  const key = 'feffe9928665731c6d6a8f9467308308'.repeat(2);
  const iv = 'cafebabefacedbaddecaf888';
  const text =
    'd9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a72' +
    '1c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39';

  it.each([
    {
      name: 'case 13: empty',
      key: zeroKey,
      iv: zeroIv,
      text: '',
      aad: '',
      ciphertext: '',
      tag: '530f8afbc74536b9a963b4f1c4cb738b',
    },
    {
      name: 'case 14: one block',
      key: zeroKey,
      iv: zeroIv,
      text: '00'.repeat(16),
      aad: '',
      ciphertext: 'cea7403d4d606b6e074ec5d3baf39d18',
      tag: 'd0d1c8a799996bf0265b98b5d48ab919',
    },
    {
      name: 'case 16: with AAD',
      key,
      iv,
      text,
      aad: 'feedfacedeadbeeffeedfacedeadbeefabaddad2',
      ciphertext:
        '522dc1f099567d07f47f37a32a84427d643a8cdcbfe5c0c97598a2bd2555d1aa' +
        '8cb08e48590dbb3da7b08b1056828838c5f61e6393ba7a0abcc9f662',
      tag: '76fc6ece0f4e1768cddf8853bb2d551b',
    },
  ])('$name', async (vector) => {
    const vectorKey = await importAesKey(hex(vector.key));
    const vectorAad = hex(vector.aad);
    const expected = {
      iv: hex(vector.iv),
      ciphertext: concatBytes(hex(vector.ciphertext), hex(vector.tag)),
    };
    expect(await decrypt(vectorKey, expected, vectorAad)).toEqual(hex(vector.text));

    // encrypt() takes no IV on purpose, so the random source is replaced for this check.
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
      (array as unknown as Bytes).set(expected.iv);
      return array;
    });
    expect(await encrypt(vectorKey, hex(vector.text), vectorAad)).toEqual(expected);
  });
});

it('gives different output when encrypting the same text twice', async () => {
  const key = await newKey();
  const first = await encrypt(key, plaintext, aad);
  const second = await encrypt(key, plaintext, aad);
  expect(first.iv).toHaveLength(IV_BYTES);
  expect(first.iv).not.toEqual(second.iv);
  expect(first.ciphertext).not.toEqual(second.ciphertext);
});

describe('rejects any single changed bit', () => {
  it.each(['ciphertext', 'tag', 'IV', 'AAD'] as const)('in the %s', async (part) => {
    const key = await newKey();
    const { iv, ciphertext } = await encrypt(key, plaintext, aad);
    const body = ciphertext.slice(0, -TAG_BYTES);
    const tag = ciphertext.slice(-TAG_BYTES);
    expect(await decrypt(key, { iv, ciphertext }, aad)).toEqual(plaintext);

    const target = { ciphertext: body, tag, IV: iv, AAD: aad }[part];
    for (const changed of everyBitFlip(target)) {
      const attempt = decrypt(
        key,
        {
          iv: part === 'IV' ? changed : iv,
          ciphertext: concatBytes(
            part === 'ciphertext' ? changed : body,
            part === 'tag' ? changed : tag,
          ),
        },
        part === 'AAD' ? changed : aad,
      );
      await expect(attempt).rejects.toThrow(DecryptionError);
    }
  });
});

it('rejects a wrong key, a short IV and a truncated tag', async () => {
  const key = await newKey();
  const { iv, ciphertext } = await encrypt(key, plaintext, aad);
  await expect(decrypt(await newKey(), { iv, ciphertext }, aad)).rejects.toThrow(DecryptionError);
  await expect(decrypt(key, { iv: iv.slice(1), ciphertext }, aad)).rejects.toThrow(DecryptionError);
  await expect(decrypt(key, { iv, ciphertext: ciphertext.slice(0, 15) }, aad)).rejects.toThrow(
    DecryptionError,
  );
});
