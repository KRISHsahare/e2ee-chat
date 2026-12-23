import { expect, it } from 'vitest';
import { InvalidSignatureError } from './errors.ts';
import { openGroupChange, signGroupChange } from './group-change.ts';
import { exportPublicKey, generateSigningKeyPair } from './keys.ts';
import { sign } from './signatures.ts';

const BODY = '{"number":1}';

it('gives the same hash to the signer and to everyone who checks it', async () => {
  const { privateKey, publicKey } = await generateSigningKeyPair();
  const { signature, hash } = await signGroupChange(privateKey, BODY);
  expect(hash).toHaveLength(32);
  expect(await openGroupChange(await exportPublicKey(publicKey), BODY, signature)).toEqual(hash);
  // Signatures are random, but the hash must not be.
  expect((await signGroupChange(privateKey, BODY)).hash).toEqual(hash);
});

it('refuses another signer, a changed body and a signature for something else', async () => {
  const [ours, theirs] = [await generateSigningKeyPair(), await generateSigningKeyPair()];
  const key = await exportPublicKey(ours.publicKey);
  const { signature } = await signGroupChange(ours.privateKey, BODY);
  const forged = await signGroupChange(theirs.privateKey, BODY);
  const login = await sign(ours.privateKey, 'loginChallenge', new TextEncoder().encode(BODY));
  await expect(openGroupChange(key, BODY, forged.signature)).rejects.toThrow(InvalidSignatureError);
  await expect(openGroupChange(key, `${BODY} `, signature)).rejects.toThrow(InvalidSignatureError);
  await expect(openGroupChange(key, BODY, login)).rejects.toThrow(InvalidSignatureError);
});
