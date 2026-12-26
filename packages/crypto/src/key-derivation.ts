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

/** One for each message format, so that no key belongs to two of them. */
const INITIAL_ROOT_LABELS = {
  3: 'e2ee-chat/v3/ratchet/initial-root-key',
  4: 'e2ee-chat/v4/ratchet/initial-root-key',
} as const;

const RATCHET_LABELS = {
  root: 'e2ee-chat/v3/ratchet/root-key',
  chain: 'e2ee-chat/v3/ratchet/chain-key',
} as const;

const HMAC_SHA256 = { name: 'HMAC', hash: 'SHA-256', length: 256 } as const;
/** The inputs that Signal recommends for the two outputs of a chain step. */
const MESSAGE_KEY_INPUT = new Uint8Array([1]);
const CHAIN_KEY_INPUT = new Uint8Array([2]);

/**
 * Derives the first root key of the Double Ratchet from the handshake secret. All other keys follow
 * from it, so the message format is part of all of them.
 */
export async function deriveRootKey(
  handshakeSecret: CryptoKey,
  version: keyof typeof INITIAL_ROOT_LABELS,
): Promise<Bytes> {
  return hkdfRootKey(handshakeSecret, new Uint8Array(), INITIAL_ROOT_LABELS[version]);
}

/**
 * Signal's KDF_RK: HKDF with the root key as salt and the ECDH result as input. The chain key is
 * non-extractable. The root key has to be bytes, because Web Crypto takes a salt only as bytes.
 */
export async function deriveRatchetKeys(
  rootKey: Bytes,
  sharedSecret: CryptoKey,
): Promise<{ rootKey: Bytes; chainKey: CryptoKey }> {
  const [nextRootKey, chainKey] = await Promise.all([
    hkdfRootKey(sharedSecret, rootKey, RATCHET_LABELS.root),
    hkdfHmacKey(sharedSecret, rootKey, RATCHET_LABELS.chain, false),
  ]);
  return { rootKey: nextRootKey, chainKey };
}

/**
 * Signal's KDF_CK: two HMACs of the chain key give the message key and the next chain key. HMAC
 * cannot be reversed, so neither result reveals the old chain key.
 */
export async function advanceChain(
  chainKey: CryptoKey,
): Promise<{ messageKey: CryptoKey; chainKey: CryptoKey }> {
  const [message, chain] = await Promise.all(
    [MESSAGE_KEY_INPUT, CHAIN_KEY_INPUT].map(
      async (input) => new Uint8Array(await crypto.subtle.sign('HMAC', chainKey, input)),
    ),
  );
  if (!message || !chain) throw new Error('Missing HMAC output');
  try {
    const [messageKey, nextChainKey] = await Promise.all([
      crypto.subtle.importKey('raw', message, 'AES-GCM', false, ['encrypt', 'decrypt']),
      crypto.subtle.importKey('raw', chain, HMAC_SHA256, false, ['sign']),
    ]);
    return { messageKey, chainKey: nextChainKey };
  } finally {
    message.fill(0);
    chain.fill(0);
  }
}

async function hkdfRootKey(secret: CryptoKey, salt: Bytes, label: string): Promise<Bytes> {
  const key = await hkdfHmacKey(secret, salt, label, true);
  return new Uint8Array(await crypto.subtle.exportKey('raw', key));
}

async function hkdfHmacKey(
  secret: CryptoKey,
  salt: Bytes,
  label: string,
  extractable: boolean,
): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: utf8(label) },
    secret,
    HMAC_SHA256,
    extractable,
    ['sign'],
  );
}
