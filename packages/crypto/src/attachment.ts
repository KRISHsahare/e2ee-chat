/**
 * Encrypts files that are too large for a message. The server stores the result, and the key
 * travels inside an encrypted message. Every file has a random key of its own, which is used once.
 */
import { IV_BYTES, TAG_BYTES, decrypt, encrypt } from './aes-gcm.ts';
import { type Bytes, concatBytes, equalBytes, utf8 } from './bytes.ts';
import { DecryptionError } from './errors.ts';
import { deriveEncryptionKey } from './key-derivation.ts';

const CONTEXT = utf8('e2ee-chat/v1/attachment\0');
const RANDOM_BYTES = 32;

/** What the recipient needs to open a file. All of it belongs inside an encrypted message. */
export interface AttachmentKey {
  /** The key is derived from it. */
  secret: Bytes;
  /** SHA-256 of the encrypted file. With it, one message can only ever mean one file. */
  hash: Bytes;
  /** Of the content, without the padding. */
  size: number;
}

export async function sealAttachment(content: Bytes): Promise<{ key: AttachmentKey; data: Bytes }> {
  const secret = randomBytes();
  const size = content.length;
  const padded = new Uint8Array(paddedSize(size));
  padded.set(content);
  const { iv, ciphertext } = await encrypt(await fileKey(secret), padded, context(size));
  const data = concatBytes(iv, ciphertext);
  return { key: { secret, hash: await sha256(data), size }, data };
}

/** Throws DecryptionError if this is not exactly the file that the key belongs to. */
export async function openAttachment(
  { secret, hash, size }: AttachmentKey,
  data: Bytes,
): Promise<Bytes> {
  if (data.length !== sealedSize(size) || !equalBytes(await sha256(data), hash)) {
    throw new DecryptionError('This is another file, or it was changed');
  }
  const sealed = { iv: data.slice(0, IV_BYTES), ciphertext: data.subarray(IV_BYTES) };
  return (await decrypt(await fileKey(secret), sealed, context(size))).subarray(0, size);
}

/** How large a file is after encryption. */
export const sealedSize = (size: number): number => IV_BYTES + paddedSize(size) + TAG_BYTES;

/**
 * Whoever knows the token may fetch the file. The server only stores the ID, from which nobody can
 * get back to the token.
 */
export async function createAttachmentToken(): Promise<{ token: Bytes; id: Bytes }> {
  const token = randomBytes();
  return { token, id: await attachmentId(token) };
}

export const attachmentId = (token: Bytes): Promise<Bytes> => sha256(token);

/**
 * Padmé, from "Reducing Metadata Leakage from Encrypted Files and Communication with PURBs"
 * (PoPETs 2019). It hides the exact size and adds 12 % at most. The size still shows roughly.
 */
export function paddedSize(size: number): number {
  const length = Math.max(size, 2);
  const exponent = Math.floor(Math.log2(length));
  const kept = Math.floor(Math.log2(exponent)) + 1;
  const step = 2 ** (exponent - kept);
  return Math.ceil(length / step) * step;
}

/** The size is authenticated, so that the end of the content cannot be moved. */
function context(size: number): Bytes {
  const number = new Uint8Array(4);
  new DataView(number.buffer).setUint32(0, size);
  return concatBytes(CONTEXT, number);
}

async function fileKey(secret: Bytes): Promise<CryptoKey> {
  const shared = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return deriveEncryptionKey(shared, 'attachmentEncryption');
}

const randomBytes = (): Bytes => crypto.getRandomValues(new Uint8Array(RANDOM_BYTES));

const sha256 = async (bytes: Bytes): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
