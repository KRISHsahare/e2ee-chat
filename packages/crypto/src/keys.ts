import type { Bytes } from './bytes.ts';
import { InvalidPublicKeyError } from './errors.ts';

/** Uncompressed P-256 point: the byte 0x04, then 32-byte X and Y coordinates. */
const PUBLIC_KEY_BYTES = 65;
const UNCOMPRESSED_POINT = 0x04;

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;

/**
 * Creates a P-256 key pair for key agreement. The private key is non-extractable: code can
 * use it, but Web Crypto refuses to export its bytes. Public keys can always be exported.
 */
export async function generateEcdhKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(ECDH, false, ['deriveKey', 'deriveBits']);
}

/**
 * Creates a P-256 key pair for signatures, with a non-extractable private key. Keep it
 * separate from the ECDH pair: one key should have one job.
 */
export async function generateSigningKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(ECDSA, false, ['sign', 'verify']);
}

/** Exports an ECDH or signing public key as 65 raw bytes. Rejects private keys. */
export async function exportPublicKey(key: CryptoKey): Promise<Bytes> {
  if (key.type !== 'public') throw new TypeError('Only public keys can be exported');
  return new Uint8Array(await crypto.subtle.exportKey('raw', key));
}

/** Imports a peer's ECDH public key. Throws InvalidPublicKeyError if it is not valid. */
export async function importEcdhPublicKey(bytes: Bytes): Promise<CryptoKey> {
  return importPublicKey(bytes, ECDH, []);
}

/** Imports a peer's signing public key. Throws InvalidPublicKeyError if it is not valid. */
export async function importSigningPublicKey(bytes: Bytes): Promise<CryptoKey> {
  return importPublicKey(bytes, ECDSA, ['verify']);
}

async function importPublicKey(
  bytes: Bytes,
  algorithm: typeof ECDH | typeof ECDSA,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  if (bytes.length !== PUBLIC_KEY_BYTES || bytes[0] !== UNCOMPRESSED_POINT) {
    throw new InvalidPublicKeyError('Expected a 65-byte uncompressed P-256 public key');
  }
  try {
    // Web Crypto checks that the point is on the curve, which blocks invalid-curve attacks.
    return await crypto.subtle.importKey('raw', bytes, algorithm, true, usages);
  } catch (cause) {
    throw new InvalidPublicKeyError('Not a valid point on the P-256 curve', { cause });
  }
}
