import { describe, expect, it } from 'vitest';
import { InvalidPublicKeyError } from './errors.ts';
import {
  exportPublicKey,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  importEcdhPublicKey,
  importSigningPublicKey,
} from './keys.ts';

describe.each([
  ['ECDH', generateEcdhKeyPair, importEcdhPublicKey],
  ['signing', generateSigningKeyPair, importSigningPublicKey],
])('%s keys', (_name, generate, importKey) => {
  it('never exports the private key', async () => {
    const { privateKey } = await generate();
    expect(privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('pkcs8', privateKey)).rejects.toThrow();
    await expect(crypto.subtle.exportKey('jwk', privateKey)).rejects.toThrow();
    await expect(exportPublicKey(privateKey)).rejects.toThrow(TypeError);
  });

  it('exports and imports a public key unchanged', async () => {
    const { publicKey } = await generate();
    const bytes = await exportPublicKey(publicKey);
    expect(bytes).toHaveLength(65);
    expect(await exportPublicKey(await importKey(bytes))).toEqual(bytes);
  });

  it('rejects invalid public keys', async () => {
    const valid = await exportPublicKey((await generate()).publicKey);
    const offCurve = valid.slice();
    offCurve[64] = (offCurve[64] ?? 0) ^ 1;
    const wrongPrefix = valid.slice();
    wrongPrefix[0] = 0x05;
    const compressed = valid.slice(0, 33);
    compressed[0] = 0x02;
    const zeroPoint = new Uint8Array(65);
    zeroPoint[0] = 0x04;

    const invalid = [
      offCurve,
      wrongPrefix,
      compressed,
      zeroPoint,
      new Uint8Array(),
      new Uint8Array([0]),
      valid.slice(0, 64),
      new Uint8Array([...valid, 0]),
    ];
    for (const bytes of invalid) {
      await expect(importKey(bytes)).rejects.toThrow(InvalidPublicKeyError);
    }
  });
});
