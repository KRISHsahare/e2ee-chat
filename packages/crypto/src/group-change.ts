import { type Bytes, concatBytes, utf8 } from './bytes.ts';
import { InvalidSignatureError } from './errors.ts';
import { importSigningPublicKey } from './keys.ts';
import { sign, verify } from './signatures.ts';

const HASH_LABEL = 'e2ee-chat/v1/hash/group-change';

/**
 * Signs one change to a group. The body is signed exactly as it is written, so both sides never have
 * to agree on how to write the same thing. What it means is up to the caller.
 */
export async function signGroupChange(
  privateKey: CryptoKey,
  body: string,
): Promise<{ signature: Bytes; hash: Bytes }> {
  const data = utf8(body);
  return { signature: await sign(privateKey, 'groupChange', data), hash: await hashOf(data) };
}

/**
 * Checks the signature of a change and returns its hash, which the next change refers to. Throws
 * InvalidSignatureError if it was not made with this key.
 *
 * The signature is not part of the hash, because one body can have several valid signatures.
 */
export async function openGroupChange(
  signingKey: Bytes,
  body: string,
  signature: Bytes,
): Promise<Bytes> {
  const data = utf8(body);
  const publicKey = await importSigningPublicKey(signingKey);
  if (!(await verify(publicKey, 'groupChange', signature, data))) {
    throw new InvalidSignatureError('The change to the group was not signed with this key');
  }
  return hashOf(data);
}

async function hashOf(data: Bytes): Promise<Bytes> {
  const labelled = concatBytes(utf8(HASH_LABEL), new Uint8Array([0]), data);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', labelled));
}
