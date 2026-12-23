import { decrypt, encrypt } from './aes-gcm.ts';
import { type Bytes, utf8 } from './bytes.ts';
import { DecryptionError } from './errors.ts';
import { type PrekeyBundle, createSignedIdentity, signPrekey } from './handshake.ts';
import { deriveSharedSecret } from './key-derivation.ts';
import { exportPublicKey, generateEcdhKeyPair, generateSigningKeyPair } from './keys.ts';

export function hex(value: string): Bytes {
  return new Uint8Array((value.match(/../g) ?? []).map((byte) => parseInt(byte, 16)));
}

/** Returns one copy per bit of the input, each with only that bit changed. */
export function everyBitFlip(bytes: Bytes): Bytes[] {
  return Array.from({ length: bytes.length * 8 }, (_, bit) =>
    bytes.map((byte, index) => (index === bit >> 3 ? byte ^ (1 << (bit & 7)) : byte)),
  );
}

export async function importAesKey(bytes: Bytes): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** A shared secret between two new key pairs. */
export async function newSharedSecret(): Promise<CryptoKey> {
  const [ours, theirs] = await Promise.all([generateEcdhKeyPair(), generateEcdhKeyPair()]);
  return deriveSharedSecret(ours.privateKey, theirs.publicKey);
}

/** A user with every key a handshake needs. */
export async function createUser(withOneTimePrekey = true) {
  const [identityPair, signingPair, signedPrekeyPair, oneTimePair] = await Promise.all([
    generateEcdhKeyPair(),
    generateSigningKeyPair(),
    generateEcdhKeyPair(),
    generateEcdhKeyPair(),
  ]);
  const identity = await createSignedIdentity(identityPair, signingPair);
  const prekey = await exportPublicKey(signedPrekeyPair.publicKey);
  const prekeyDetails = { keyId: 1, createdAt: Date.now(), publicKey: prekey };
  const bundle: PrekeyBundle = {
    identity,
    signedPrekey: {
      ...prekeyDetails,
      signature: await signPrekey(signingPair.privateKey, prekeyDetails),
    },
    oneTimePrekey: withOneTimePrekey
      ? { keyId: 7, publicKey: await exportPublicKey(oneTimePair.publicKey) }
      : null,
  };
  return {
    own: { identity, identityPrivateKey: identityPair.privateKey },
    prekeys: {
      signedPrekey: signedPrekeyPair.privateKey,
      oneTimePrekey: withOneTimePrekey ? oneTimePair.privateKey : null,
    },
    signingPrivateKey: signingPair.privateKey,
    bundle,
  };
}

const noAad = new Uint8Array();

/**
 * Whether two keys are the same. Keys cannot be exported to compare them, so this checks
 * whether one can decrypt what the other encrypted.
 */
export async function isSameKey(a: CryptoKey, b: CryptoKey): Promise<boolean> {
  try {
    await decrypt(b, await encrypt(a, utf8('test'), noAad), noAad);
    return true;
  } catch (error) {
    if (error instanceof DecryptionError) return false;
    throw error;
  }
}

/** Random numbers that are the same on every run, so a failing test can be repeated (mulberry32). */
export function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}
