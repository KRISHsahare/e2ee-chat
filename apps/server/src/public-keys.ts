/**
 * Checks public keys and signatures. The server only ever verifies: it holds no private keys,
 * and ESLint stops it from importing the encryption library.
 */
import type { Registration, SignedPrekey } from './validation.ts';

type Bytes = Uint8Array<ArrayBuffer>;

/** These must match SIGNATURE_LABELS in packages/crypto/src/signatures.ts. */
const SIGNATURE_LABELS = {
  identityKey: 'e2ee-chat/v1/signature/ecdh-public-key',
  signedPrekey: 'e2ee-chat/v1/signature/signed-prekey',
  datedPrekey: 'e2ee-chat/v2/signature/signed-prekey',
  loginChallenge: 'e2ee-chat/v1/signature/login-challenge',
  accountDeletion: 'e2ee-chat/v1/signature/account-deletion',
  deviceList: 'e2ee-chat/v1/signature/device-list',
  deviceProof: 'e2ee-chat/v1/signature/device-proof',
  recovery: 'e2ee-chat/v1/signature/recovery',
} as const;

const P256_ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;

export async function verifySignature(
  signingKey: Bytes,
  purpose: keyof typeof SIGNATURE_LABELS,
  signature: Bytes,
  data: Bytes,
): Promise<boolean> {
  const key = await crypto.subtle.importKey('raw', signingKey, P256_ECDSA, false, ['verify']);
  const signed = Buffer.concat([Buffer.from(`${SIGNATURE_LABELS[purpose]}\0`), data]);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, signed);
}

/** Returns whether every key is a valid uncompressed P-256 point. */
export async function areValidPublicKeys(keys: Bytes[]): Promise<boolean> {
  if (keys.some((key) => key[0] !== 0x04)) return false;
  const imports = keys.map((key) =>
    crypto.subtle.importKey('raw', key, { name: 'ECDH', namedCurve: 'P-256' }, false, []),
  );
  return (await Promise.allSettled(imports)).every(({ status }) => status === 'fulfilled');
}

/** Checks all keys in a registration, and that the signing key signed the long-lived ones. */
export async function isValidRegistration(registration: Registration): Promise<boolean> {
  const { identityKey, identityKeySignature, signingKey, signedPrekey } = registration;
  const keys = [
    identityKey,
    signingKey,
    signedPrekey.publicKey,
    ...registration.oneTimePrekeys.map((prekey) => prekey.publicKey),
  ];
  return (
    (await areValidPublicKeys(keys)) &&
    (await verifySignature(signingKey, 'identityKey', identityKeySignature, identityKey)) &&
    (await verifyPrekey(signingKey, signedPrekey))
  );
}

/** Whether a new signed prekey is a real key, signed together with its ID and date. */
export async function isValidSignedPrekey(signingKey: Bytes, prekey: SignedPrekey) {
  return (await areValidPublicKeys([prekey.publicKey])) && (await verifyPrekey(signingKey, prekey));
}

async function verifyPrekey(
  signingKey: Bytes,
  { keyId, createdAt, publicKey, signature }: Registration['signedPrekey'],
): Promise<boolean> {
  if (createdAt === undefined) {
    return verifySignature(signingKey, 'signedPrekey', signature, publicKey);
  }
  // The same bytes as prekeyBytes in packages/crypto/src/handshake.ts.
  const data = new Uint8Array(12 + publicKey.length);
  const view = new DataView(data.buffer);
  view.setUint32(0, keyId);
  view.setBigUint64(4, BigInt(createdAt));
  data.set(publicKey, 12);
  return verifySignature(signingKey, 'datedPrekey', signature, data);
}
