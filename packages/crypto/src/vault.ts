/**
 * The key that encrypts stored data, and the passphrase that protects it. The data key is random.
 * The passphrase only wraps it, so changing the passphrase does not mean encrypting everything again.
 */
import { type Bytes, utf8 } from './bytes.ts';
import { DecryptionError } from './errors.ts';

/**
 * What OWASP recommends for PBKDF2 with HMAC-SHA-256 (December 2026). Argon2id would resist guessing
 * better, but Web Crypto does not have it. See docs/PHASE_3_SECURITY_PLAN.md.
 */
const ROUNDS = 600_000;
/** More would only be there to keep the browser busy. */
const MAX_ROUNDS = 10_000_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const KEY_USES: KeyUsage[] = ['encrypt', 'decrypt'];

/** Everything needed to open the vault, except the passphrase. None of it is secret. */
export interface WrappedVaultKey {
  salt: Bytes;
  rounds: number;
  iv: Bytes;
  wrappedKey: Bytes;
}

/** Creates a random key for stored data. The returned key is non-extractable. */
export async function createVault(
  passphrase: string,
): Promise<{ key: CryptoKey; wrapped: WrappedVaultKey }> {
  // Extractable only here, because Web Crypto wraps nothing else.
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, KEY_USES);
  const wrapped = await wrap(passphrase, key);
  return { key: await openVault(passphrase, wrapped), wrapped };
}

/** Throws DecryptionError if the passphrase is wrong, or if anything was changed. */
export async function openVault(passphrase: string, wrapped: WrappedVaultKey): Promise<CryptoKey> {
  return unwrap(passphrase, wrapped, false);
}

/** Wraps the same key for a new passphrase. Throws DecryptionError if the old one is wrong. */
export async function changePassphrase(
  oldPassphrase: string,
  newPassphrase: string,
  wrapped: WrappedVaultKey,
): Promise<WrappedVaultKey> {
  return wrap(newPassphrase, await unwrap(oldPassphrase, wrapped, true));
}

async function wrap(passphrase: string, key: CryptoKey): Promise<WrappedVaultKey> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const wrappingKey = await deriveWrappingKey(passphrase, salt, ROUNDS);
  const wrappedKey = await crypto.subtle.wrapKey('raw', key, wrappingKey, gcm(iv));
  return { salt, rounds: ROUNDS, iv, wrappedKey: new Uint8Array(wrappedKey) };
}

async function unwrap(
  passphrase: string,
  { salt, rounds, iv, wrappedKey }: WrappedVaultKey,
  extractable: boolean,
): Promise<CryptoKey> {
  if (rounds > MAX_ROUNDS) throw new DecryptionError('The vault could not be opened');
  const wrappingKey = await deriveWrappingKey(passphrase, salt, rounds);
  try {
    return await crypto.subtle.unwrapKey(
      'raw',
      wrappedKey,
      wrappingKey,
      gcm(iv),
      'AES-GCM',
      extractable,
      KEY_USES,
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === 'OperationError') {
      throw new DecryptionError('The vault could not be opened');
    }
    throw error;
  }
}

/** Internal: exported only for the test with the numbers of RFC 7914. */
export async function deriveWrappingKey(
  passphrase: string,
  salt: Bytes,
  rounds: number,
): Promise<CryptoKey> {
  // Keyboards can encode the same letter in different ways.
  const bytes = utf8(passphrase.normalize('NFKC'));
  const secret = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds },
    secret,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  );
}

const gcm = (iv: Bytes): AesGcmParams => ({
  name: 'AES-GCM',
  iv,
  additionalData: utf8('e2ee-chat/v1/vault-key'),
});
