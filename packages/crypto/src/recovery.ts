/**
 * What helps when the first device of an account is lost. Its keys cannot be copied, so nothing can
 * bring them back. Instead, a key of its own is announced in the signed list of devices, and lies in
 * a file. It does one thing: it signs that new keys take over the account.
 *
 * Described in docs/MULTIDEVICE_ARCHITECTURE.md. Contacts still have to accept the new keys.
 */
import { openBackup, sealBackup } from './backup.ts';
import { type Bytes, concatBytes, fromUtf8, utf8 } from './bytes.ts';
import { InvalidMessageError, InvalidSignatureError } from './errors.ts';
import type { PublicIdentity } from './handshake.ts';
import { exportPublicKey, importSigningPublicKey } from './keys.ts';
import { sign, verify } from './signatures.ts';

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const PUBLIC_KEY_BYTES = 65;
const HASH_BYTES = 32;

/** Which keys take over which account. */
export interface RecoveryClaim {
  username: string;
  /** Of the new first device. */
  identity: PublicIdentity;
  /** The hash of the last list, so that a proof works only once. */
  lastList: Bytes;
}

/**
 * Makes a recovery key, and a file with it that only the code opens. Nothing of the private key is
 * kept. The public one has to go into the list of devices.
 */
export async function createRecovery(
  username: string,
): Promise<{ publicKey: Bytes; code: string; file: Bytes }> {
  // The only key that can be exported, because it has to get into the file.
  const pair = await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']);
  const publicKey = await exportPublicKey(pair.publicKey);
  const secret = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const content = concatBytes(publicKey, new Uint8Array([secret.length]), secret, utf8(username));
  try {
    return { publicKey, ...(await sealBackup(content, 'recovery')) };
  } finally {
    secret.fill(0);
    content.fill(0);
  }
}

/** Throws like openBackup, if the code is wrong or this is another file. */
export async function openRecovery(
  code: string,
  file: Bytes,
): Promise<{ username: string; publicKey: Bytes; privateKey: CryptoKey }> {
  const content = await openBackup(code, file, 'recovery');
  const start = PUBLIC_KEY_BYTES + 1;
  const end = start + (content[PUBLIC_KEY_BYTES] ?? 0);
  try {
    return {
      publicKey: content.slice(0, PUBLIC_KEY_BYTES),
      privateKey: await crypto.subtle.importKey('pkcs8', content.slice(start, end), ECDSA, false, [
        'sign',
      ]),
      username: fromUtf8(content.slice(end)),
    };
  } catch (cause) {
    throw new InvalidMessageError('The recovery file is damaged', { cause });
  } finally {
    content.fill(0);
  }
}

export async function signRecovery(privateKey: CryptoKey, claim: RecoveryClaim): Promise<Bytes> {
  return sign(privateKey, 'recovery', bytesOf(claim));
}

/** Throws InvalidSignatureError unless the holder of the announced key signed exactly this. */
export async function checkRecovery(
  recoveryKey: Bytes,
  claim: RecoveryClaim,
  signature: Bytes,
): Promise<void> {
  const key = await importSigningPublicKey(recoveryKey);
  if (!(await verify(key, 'recovery', signature, bytesOf(claim)))) {
    throw new InvalidSignatureError('The recovery was not signed with the announced key');
  }
}

/** Only the name varies in length, so it is last. */
function bytesOf({ username, identity, lastList }: RecoveryClaim): Bytes {
  const { identityKey, signingKey } = identity;
  const isRight =
    identityKey.length === PUBLIC_KEY_BYTES &&
    signingKey.length === PUBLIC_KEY_BYTES &&
    lastList.length === HASH_BYTES;
  if (!isRight) throw new RangeError('The keys or the hash have a wrong length');
  return concatBytes(lastList, identityKey, signingKey, utf8(username));
}
