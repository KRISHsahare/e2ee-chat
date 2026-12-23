/**
 * An X3DH-style handshake on P-256. It lets a sender agree on a secret with a recipient who is
 * offline, using public keys the recipient uploaded earlier. See docs/PROTOCOL.md.
 */
import { type Bytes, concatBytes, utf8 } from './bytes.ts';
import { InvalidSignatureError } from './errors.ts';
import {
  exportPublicKey,
  generateEcdhKeyPair,
  importEcdhPublicKey,
  importSigningPublicKey,
} from './keys.ts';
import { sign, verify } from './signatures.ts';

const ECDH_OUTPUT_BITS = 256;
export const SESSION_ID_BYTES = 16;

/** The two long-term public keys that identify a user. */
export interface PublicIdentity {
  /** ECDH key, used in the handshake. */
  identityKey: Bytes;
  /** ECDSA key. This is what users compare to check who they are talking to. */
  signingKey: Bytes;
}

export interface SignedIdentity extends PublicIdentity {
  /** Signature of identityKey by signingKey. */
  identityKeySignature: Bytes;
}

export interface PrekeyDetails {
  keyId: number;
  /** Milliseconds since 1970, by its owner's clock. */
  createdAt: number;
  publicKey: Bytes;
}

export interface SignedPrekey extends Omit<PrekeyDetails, 'createdAt'> {
  /** Null in the older form, whose signature covers neither the ID nor a date. */
  createdAt: number | null;
  signature: Bytes;
}

/** What a sender needs to start a conversation. The server provides it, so it is not trusted. */
export interface PrekeyBundle {
  identity: SignedIdentity;
  signedPrekey: SignedPrekey;
  oneTimePrekey: { keyId: number; publicKey: Bytes } | null;
}

/** What the recipient needs to derive the same secret. Sent with the first messages. */
export interface Handshake {
  identity: SignedIdentity;
  ephemeralKey: Bytes;
  signedPrekeyId: number;
  oneTimePrekeyId: number | null;
}

/** Our own identity, with its private key. */
export interface OwnIdentity {
  identity: SignedIdentity;
  identityPrivateKey: CryptoKey;
}

export interface HandshakeResult {
  /** A non-extractable HKDF key. Pass it to startRatchet or acceptRatchet. */
  secret: CryptoKey;
  sessionId: Bytes;
}

/** Signs our ECDH identity key and returns the public identity to share. */
export async function createSignedIdentity(
  identity: CryptoKeyPair,
  signing: CryptoKeyPair,
): Promise<SignedIdentity> {
  const identityKey = await exportPublicKey(identity.publicKey);
  return {
    identityKey,
    signingKey: await exportPublicKey(signing.publicKey),
    identityKeySignature: await sign(signing.privateKey, 'ecdhPublicKey', identityKey),
  };
}

/** Signs a prekey together with its ID and date, so that the server can change none of them. */
export async function signPrekey(
  signingPrivateKey: CryptoKey,
  prekey: PrekeyDetails,
): Promise<Bytes> {
  return sign(signingPrivateKey, 'datedPrekey', prekeyBytes(prekey));
}

/** ID (4 bytes), date (8 bytes), key (65 bytes). Fixed lengths leave only one way to read it. */
function prekeyBytes({ keyId, createdAt, publicKey }: PrekeyDetails): Bytes {
  const start = new Uint8Array(12);
  const view = new DataView(start.buffer);
  view.setUint32(0, keyId);
  view.setBigUint64(4, BigInt(createdAt));
  return concatBytes(start, publicKey);
}

async function verifyPrekey(signingKey: CryptoKey, prekey: SignedPrekey): Promise<boolean> {
  const { keyId, createdAt, publicKey, signature } = prekey;
  if (createdAt === null) return verify(signingKey, 'signedPrekey', signature, publicKey);
  // It comes from the server, which could send anything, and BigInt throws for fractions.
  if (!Number.isSafeInteger(createdAt) || createdAt < 0) return false;
  return verify(signingKey, 'datedPrekey', signature, prekeyBytes({ keyId, createdAt, publicKey }));
}

/**
 * Starts a conversation, as the sender. Throws InvalidSignatureError or InvalidPublicKeyError
 * before using any key that does not check out.
 *
 * This proves that the bundle's keys belong together, not that they belong to the right person.
 * The caller must compare the identity with the one it already knows, and decide whether the
 * prekey is too old.
 */
export async function startHandshake(
  sender: OwnIdentity,
  bundle: PrekeyBundle,
): Promise<HandshakeResult & { handshake: Handshake }> {
  const { signedPrekey, oneTimePrekey } = bundle;
  const { identityKey, signingKey } = await importIdentity(bundle.identity);
  if (!(await verifyPrekey(signingKey, signedPrekey))) {
    throw new InvalidSignatureError('The signature on the prekey is not valid');
  }

  const recipientPrekey = await importEcdhPublicKey(signedPrekey.publicKey);
  const ephemeral = await generateEcdhKeyPair();
  const pairs: KeyPairing[] = [
    [sender.identityPrivateKey, recipientPrekey],
    [ephemeral.privateKey, identityKey],
    [ephemeral.privateKey, recipientPrekey],
  ];
  if (oneTimePrekey) {
    pairs.push([ephemeral.privateKey, await importEcdhPublicKey(oneTimePrekey.publicKey)]);
  }

  const ephemeralKey = await exportPublicKey(ephemeral.publicKey);
  return {
    secret: await combine(pairs),
    sessionId: await sessionIdFor(ephemeralKey),
    handshake: {
      identity: sender.identity,
      ephemeralKey,
      signedPrekeyId: signedPrekey.keyId,
      oneTimePrekeyId: oneTimePrekey?.keyId ?? null,
    },
  };
}

/**
 * Derives the same secret, as the recipient. The caller looks up the prekeys named in the
 * handshake. A wrong or forged handshake gives a secret that decrypts nothing.
 */
export async function acceptHandshake(
  recipient: OwnIdentity,
  prekeys: { signedPrekey: CryptoKey; oneTimePrekey: CryptoKey | null },
  handshake: Handshake,
): Promise<HandshakeResult> {
  const { identityKey } = await importIdentity(handshake.identity);
  const ephemeralKey = await importEcdhPublicKey(handshake.ephemeralKey);
  // The same four pairs as in startHandshake, in the same order, seen from the other side.
  const pairs: KeyPairing[] = [
    [prekeys.signedPrekey, identityKey],
    [recipient.identityPrivateKey, ephemeralKey],
    [prekeys.signedPrekey, ephemeralKey],
  ];
  if (prekeys.oneTimePrekey) pairs.push([prekeys.oneTimePrekey, ephemeralKey]);
  return {
    secret: await combine(pairs),
    sessionId: await sessionIdFor(handshake.ephemeralKey),
  };
}

/** Names a session after its ephemeral key, which is new for every handshake. */
export async function sessionIdFor(ephemeralKey: Bytes): Promise<Bytes> {
  const input = concatBytes(utf8('e2ee-chat/v2/session-id\0'), ephemeralKey);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', input)).slice(0, SESSION_ID_BYTES);
}

/** Checks that the signing key signed the ECDH key, so neither can be swapped alone. */
async function importIdentity(identity: SignedIdentity) {
  const signingKey = await importSigningPublicKey(identity.signingKey);
  const identityKey = await importEcdhPublicKey(identity.identityKey);
  const { identityKeySignature } = identity;
  if (!(await verify(signingKey, 'ecdhPublicKey', identityKeySignature, identity.identityKey))) {
    throw new InvalidSignatureError('The signature on the identity key is not valid');
  }
  return { signingKey, identityKey };
}

type KeyPairing = [privateKey: CryptoKey, publicKey: CryptoKey];

/**
 * Runs each ECDH and feeds all outputs into HKDF as one input. Web Crypto cannot join secrets
 * internally, so the raw outputs are in memory for a moment. They are overwritten afterwards,
 * and never used as keys themselves.
 */
async function combine(pairs: KeyPairing[]): Promise<CryptoKey> {
  const outputs = await Promise.all(
    pairs.map(
      async ([privateKey, publicKey]) =>
        new Uint8Array(
          await crypto.subtle.deriveBits(
            { name: 'ECDH', public: publicKey },
            privateKey,
            ECDH_OUTPUT_BITS,
          ),
        ),
    ),
  );
  const joined = concatBytes(...outputs);
  try {
    return await crypto.subtle.importKey('raw', joined, 'HKDF', false, ['deriveKey']);
  } finally {
    for (const bytes of [joined, ...outputs]) bytes.fill(0);
  }
}
