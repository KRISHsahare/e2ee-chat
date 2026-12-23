import { expect, it } from 'vitest';
import { concatBytes, utf8 } from './bytes.ts';
import { generateSigningKeyPair } from './keys.ts';
import { sign, verify } from './signatures.ts';
import { everyBitFlip } from './test-helpers.ts';

const data = utf8('key bytes');

it('verifies a genuine signature', async () => {
  const { privateKey, publicKey } = await generateSigningKeyPair();
  const signature = await sign(privateKey, 'ecdhPublicKey', data);
  expect(signature).toHaveLength(64);
  expect(await verify(publicKey, 'ecdhPublicKey', signature, data)).toBe(true);
});

it('rejects changed data, a changed signature and another signer', async () => {
  const { privateKey, publicKey } = await generateSigningKeyPair();
  const other = await generateSigningKeyPair();
  const signature = await sign(privateKey, 'ecdhPublicKey', data);

  expect(await verify(other.publicKey, 'ecdhPublicKey', signature, data)).toBe(false);
  for (const changed of everyBitFlip(data)) {
    expect(await verify(publicKey, 'ecdhPublicKey', signature, changed)).toBe(false);
  }
  for (const changed of everyBitFlip(signature)) {
    expect(await verify(publicKey, 'ecdhPublicKey', changed, data)).toBe(false);
  }
});

it('signs the purpose label together with the data', async () => {
  const { privateKey, publicKey } = await generateSigningKeyPair();
  const signature = await sign(privateKey, 'ecdhPublicKey', data);
  const algorithm = { name: 'ECDSA', hash: 'SHA-256' };
  const labelled = concatBytes(utf8('e2ee-chat/v1/signature/ecdh-public-key\0'), data);
  expect(await crypto.subtle.verify(algorithm, publicKey, signature, data)).toBe(false);
  expect(await crypto.subtle.verify(algorithm, publicKey, signature, labelled)).toBe(true);
});
