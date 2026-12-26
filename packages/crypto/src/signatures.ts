import { type Bytes, concatBytes, utf8 } from './bytes.ts';

const ECDSA_SHA256 = { name: 'ECDSA', hash: 'SHA-256' } as const;

/**
 * What a signature is for. The label is signed together with the data, so a signature made
 * for one purpose is never valid for another.
 */
const SIGNATURE_LABELS = {
  ecdhPublicKey: 'e2ee-chat/v1/signature/ecdh-public-key',
  /** Without the ID and date. Only checked for apps that have not replaced theirs yet. */
  signedPrekey: 'e2ee-chat/v1/signature/signed-prekey',
  datedPrekey: 'e2ee-chat/v2/signature/signed-prekey',
  loginChallenge: 'e2ee-chat/v1/signature/login-challenge',
  groupChange: 'e2ee-chat/v1/signature/group-change',
  accountDeletion: 'e2ee-chat/v1/signature/account-deletion',
  /** The list of an account's devices. */
  deviceList: 'e2ee-chat/v1/signature/device-list',
  /** A device agrees to belong to an account. */
  deviceProof: 'e2ee-chat/v1/signature/device-proof',
  /** A new device has checked the list that it is in. */
  deviceLinked: 'e2ee-chat/v1/signature/device-linked',
  /** New keys take over an account whose first device is lost. */
  recovery: 'e2ee-chat/v1/signature/recovery',
} as const;

export type SignaturePurpose = keyof typeof SIGNATURE_LABELS;

/** Signs data for one purpose with ECDSA P-256 and SHA-256. Returns 64 bytes (r, then s). */
export async function sign(
  privateKey: CryptoKey,
  purpose: SignaturePurpose,
  data: Bytes,
): Promise<Bytes> {
  return new Uint8Array(
    await crypto.subtle.sign(ECDSA_SHA256, privateKey, signedBytes(purpose, data)),
  );
}

/** Returns whether the signature is valid for this public key, purpose and data. */
export async function verify(
  publicKey: CryptoKey,
  purpose: SignaturePurpose,
  signature: Bytes,
  data: Bytes,
): Promise<boolean> {
  return crypto.subtle.verify(ECDSA_SHA256, publicKey, signature, signedBytes(purpose, data));
}

/** The zero byte marks where the label ends. Labels never contain one. */
function signedBytes(purpose: SignaturePurpose, data: Bytes): Bytes {
  return concatBytes(utf8(SIGNATURE_LABELS[purpose]), new Uint8Array([0]), data);
}
