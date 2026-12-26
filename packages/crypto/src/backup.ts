/**
 * Encrypts a backup, or a recovery key, with a random recovery code. The code has 160 random bits, so nobody can guess
 * it, and no slow function is needed as for passphrases.
 */
import { IV_BYTES, TAG_BYTES, decrypt, encrypt } from './aes-gcm.ts';
import { type Bytes, concatBytes, equalBytes, utf8 } from './bytes.ts';
import { DecryptionError, InvalidMessageError } from './errors.ts';
import { hkdfAesKey } from './key-derivation.ts';

/** The start of every file, which names the format and its version, and the label of its key. */
const KINDS = {
  backup: { header: utf8('e2ee-chat/v1/backup\0'), label: 'e2ee-chat/v1/key/backup' },
  recovery: { header: utf8('e2ee-chat/v1/recovery\0'), label: 'e2ee-chat/v1/key/recovery' },
} as const;
type Kind = keyof typeof KINDS;
const SALT_BYTES = 16;
/** Crockford's base 32, which leaves out letters that look like digits. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 32;

/** 160 random bits, in groups that are easy to type. Also the code for linking a device. */
export function randomCode(): string {
  // 32 is a power of two, so each letter is equally likely.
  const letters = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  const code = Array.from(letters, (value) => ALPHABET.charAt(value % 32)).join('');
  return code.replace(/.{4}(?=.)/g, '$&-');
}

/** The code is the only way to open it, and is not stored anywhere. */
export async function sealBackup(
  content: Bytes,
  kind: Kind = 'backup',
): Promise<{ code: string; file: Bytes }> {
  const code = randomCode();
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const start = concatBytes(KINDS[kind].header, salt);
  const { iv, ciphertext } = await encrypt(
    await backupKey(code.replaceAll('-', ''), salt, kind),
    content,
    start,
  );
  return { code, file: concatBytes(start, iv, ciphertext) };
}

/**
 * Throws InvalidMessageError if this is not a backup, and DecryptionError if the code is wrong or
 * anything in the file was changed.
 */
export async function openBackup(code: string, file: Bytes, kind: Kind = 'backup'): Promise<Bytes> {
  const { header } = KINDS[kind];
  const start = file.slice(0, header.length + SALT_BYTES);
  const isBackup =
    equalBytes(start.slice(0, header.length), header) &&
    file.length >= start.length + IV_BYTES + TAG_BYTES;
  if (!isBackup) throw new InvalidMessageError(`This file is not a ${kind}`);
  const cleaned = cleanRecoveryCode(code);
  if (cleaned === undefined) throw new DecryptionError('The recovery code is not complete');
  const iv = file.slice(start.length, start.length + IV_BYTES);
  const ciphertext = file.slice(start.length + IV_BYTES);
  const key = await backupKey(cleaned, start.slice(header.length), kind);
  return decrypt(key, { iv, ciphertext }, start);
}

/** Forgives spaces, dashes, small letters and lookalikes. Undefined if it cannot be a code. */
export function cleanRecoveryCode(code: string): string | undefined {
  const cleaned = code.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  const isCode = cleaned.length === CODE_LENGTH && /^[0-9A-HJKMNP-TV-Z]+$/.test(cleaned);
  return isCode ? cleaned : undefined;
}

async function backupKey(code: string, salt: Bytes, kind: Kind): Promise<CryptoKey> {
  const secret = await crypto.subtle.importKey('raw', utf8(code), 'HKDF', false, ['deriveKey']);
  return hkdfAesKey(secret, salt, utf8(KINDS[kind].label));
}
