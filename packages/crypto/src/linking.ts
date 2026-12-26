/**
 * Linking a new device. The first device shows a random code, and the user carries it to the new one.
 * The two then exchange four messages through the server, encrypted with keys from that code. Only
 * public keys and the signed list of devices are in them. See docs/MULTIDEVICE_ARCHITECTURE.md.
 */
import { IV_BYTES, decrypt, encrypt } from './aes-gcm.ts';
import { cleanRecoveryCode, randomCode } from './backup.ts';
import { type Bytes, concatBytes, utf8 } from './bytes.ts';
import { toHex } from './device-list.ts';
import type { PublicIdentity } from './handshake.ts';
import { hkdfAesKey } from './key-derivation.ts';
import { digitGroups } from './safety-number.ts';

const LABELS = {
  id: 'e2ee-chat/v1/link/id',
  fromFirst: 'e2ee-chat/v1/key/link-from-first-device',
  fromNew: 'e2ee-chat/v1/key/link-from-new-device',
} as const;
const ID_BITS = 128;
/** 20 digits, about 66 bits. The keys it stands for would have to be found in a few minutes. */
const COMPARISON_GROUPS = 4;

/** What both devices derive from the code. The keys cannot be exported. */
export interface Link {
  /** Where the server keeps the messages. It says nothing about the code. */
  id: string;
  fromFirst: CryptoKey;
  fromNew: CryptoKey;
}

/** The four messages in their order. "offer" and "answer" come from the first device. */
export type LinkMessage = 'offer' | 'request' | 'answer' | 'done';

/** 160 random bits, so nobody can guess it, and no slow function is needed. */
export const createLinkCode = randomCode;

/** Undefined if it cannot be a code. */
export async function openLink(code: string): Promise<Link | undefined> {
  const cleaned = cleanRecoveryCode(code);
  if (cleaned === undefined) return undefined;
  const secret = await crypto.subtle.importKey('raw', utf8(cleaned), 'HKDF', false, [
    'deriveKey',
    'deriveBits',
  ]);
  const noSalt = new Uint8Array();
  const [id, fromFirst, fromNew] = await Promise.all([
    crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: noSalt, info: utf8(LABELS.id) },
      secret,
      ID_BITS,
    ),
    hkdfAesKey(secret, noSalt, utf8(LABELS.fromFirst)),
    hkdfAesKey(secret, noSalt, utf8(LABELS.fromNew)),
  ]);
  return { id: toHex(new Uint8Array(id)), fromFirst, fromNew };
}

export async function sealLinkMessage(
  link: Link,
  kind: LinkMessage,
  content: Bytes,
): Promise<Bytes> {
  const { iv, ciphertext } = await encrypt(keyFor(link, kind), content, contextOf(link, kind));
  return concatBytes(iv, ciphertext);
}

/** Throws DecryptionError if it was made with another code or for another place, or was changed. */
export async function openLinkMessage(link: Link, kind: LinkMessage, data: Bytes): Promise<Bytes> {
  const encrypted = { iv: data.slice(0, IV_BYTES), ciphertext: data.slice(IV_BYTES) };
  return decrypt(keyFor(link, kind), encrypted, contextOf(link, kind));
}

/**
 * The number that both devices show. If somebody else read the code and linked a device of their
 * own, the numbers differ. It covers everything that is about to be trusted.
 */
export async function comparisonNumber(
  linkId: string,
  account: PublicIdentity,
  device: PublicIdentity,
): Promise<string> {
  // All of a fixed length.
  const input = concatBytes(
    utf8(`e2ee-chat/v1/link-comparison\0${linkId}`),
    account.identityKey,
    account.signingKey,
    device.identityKey,
    device.signingKey,
  );
  return digitGroups(
    new Uint8Array(await crypto.subtle.digest('SHA-512', input)),
    COMPARISON_GROUPS,
  );
}

const keyFor = (link: Link, kind: LinkMessage) =>
  kind === 'offer' || kind === 'answer' ? link.fromFirst : link.fromNew;

const contextOf = (link: Link, kind: LinkMessage) =>
  utf8(`e2ee-chat/v1/link-message\0${link.id}\0${kind}`);
