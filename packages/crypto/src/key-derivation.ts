import { type Bytes, utf8 } from './bytes.ts';

/**
 * One HKDF info label per purpose. Different labels give unrelated keys from the same shared
 * secret. Never reuse or change a label; add a new one instead.
 */
export const KEY_LABELS = {
  messageEncryption: 'e2ee-chat/v2/key/message-encryption',
  attachmentEncryption: 'e2ee-chat/v2/key/attachment-encryption',
} as const;

export type KeyPurpose = keyof typeof KEY_LABELS;

/**
 * Runs ECDH between our private key and the peer's public key.
 *
 * The result is a non-extractable HKDF key, not an encryption key. The raw ECDH output stays
 * inside Web Crypto, and the only thing the result can do is derive other keys.
 */
export async function deriveSharedSecret(
  ourPrivateKey: CryptoKey,
  peerPublicKey: CryptoKey,
): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    { name: 'ECDH', public: peerPublicKey },
    ourPrivateKey,
    { name: 'HKDF' },
    false,
    ['deriveKey'],
  );
}

/** Derives the non-extractable AES-256-GCM key for one purpose from a shared secret. */
export async function deriveEncryptionKey(
  sharedSecret: CryptoKey,
  purpose: KeyPurpose,
): Promise<CryptoKey> {
  // No salt: HKDF allows this, and an ECDH secret already has enough randomness. A salt would
  // also have to be agreed by both sides.
  return hkdfAesKey(sharedSecret, new Uint8Array(), utf8(KEY_LABELS[purpose]));
}

/** HKDF-SHA-256 to an AES-256-GCM key. Internal: exported only for the RFC 5869 tests. */
export async function hkdfAesKey(secret: CryptoKey, salt: Bytes, info: Bytes): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    secret,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}
