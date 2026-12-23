import type { Bytes } from './bytes.ts';
import { DecryptionError } from './errors.ts';

export const IV_BYTES = 12;
export const TAG_BYTES = 16;

export interface Encrypted {
  /** Random value used once. It is not secret. */
  iv: Bytes;
  /** The ciphertext followed by the 16-byte authentication tag. */
  ciphertext: Bytes;
}

/**
 * Encrypts with AES-256-GCM. The AAD is not encrypted, but decryption fails if it changes.
 *
 * The IV is always generated here and cannot be passed in, because reusing an IV with the
 * same key breaks AES-GCM. With random IVs, stay below 2^32 messages per key.
 */
export async function encrypt(key: CryptoKey, plaintext: Bytes, aad: Bytes): Promise<Encrypted> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(gcm(iv, aad), key, plaintext);
  return { iv, ciphertext: new Uint8Array(ciphertext) };
}

/** Decrypts and authenticates. Throws DecryptionError if the key or any input byte is wrong. */
export async function decrypt(
  key: CryptoKey,
  { iv, ciphertext }: Encrypted,
  aad: Bytes,
): Promise<Bytes> {
  if (iv.length !== IV_BYTES || ciphertext.length < TAG_BYTES) {
    throw new DecryptionError('Message could not be decrypted');
  }
  try {
    return new Uint8Array(await crypto.subtle.decrypt(gcm(iv, aad), key, ciphertext));
  } catch (error) {
    // OperationError means authentication failed. Anything else is a bug in the caller.
    if (error instanceof DOMException && error.name === 'OperationError') {
      throw new DecryptionError('Message could not be decrypted');
    }
    throw error;
  }
}

function gcm(iv: Bytes, aad: Bytes): AesGcmParams {
  return { name: 'AES-GCM', iv, additionalData: aad, tagLength: TAG_BYTES * 8 };
}
