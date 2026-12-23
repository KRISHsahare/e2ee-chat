import type { Bytes } from './bytes.ts';
import { generateEcdhKeyPair } from './keys.ts';
import { deriveSharedSecret } from './key-derivation.ts';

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
