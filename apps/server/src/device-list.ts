/**
 * The signed list of an account's devices. Only the first device signs it, with the key of the
 * account. Apps check it themselves and do not rely on this: here it only stops mistakes early.
 * Described in docs/API.md.
 */
import { createHash } from 'node:crypto';
import { areValidPublicKeys, verifySignature } from './public-keys.ts';
import { type DeviceList, deviceListBodySchema } from './validation.ts';

type Bytes = Uint8Array<ArrayBuffer>;

/** The first bytes of a SHA-256 over both keys. */
const DEVICE_ID_BYTES = 16;
/** Clocks are not exact. A list from far ahead would seem fresh for too long. */
const MAX_AHEAD_MS = 24 * 60 * 60_000;

export interface AccountKeys {
  username: string;
  identityKey: Bytes;
  signingKey: Bytes;
}

const hash = (purpose: string) => createHash('sha256').update(`e2ee-chat/v1/hash/${purpose}\0`);

/** A device's ID follows from its keys, so nobody can choose it. */
export function deviceIdOf(identityKey: Uint8Array, signingKey: Uint8Array): Bytes {
  const digest = hash('device-id').update(identityKey).update(signingKey).digest();
  return new Uint8Array(digest.subarray(0, DEVICE_ID_BYTES));
}

/** What the next list refers to. The signature is not part of it, because one text can have several. */
export function deviceListHash(body: string): Bytes {
  return new Uint8Array(hash('device-list').update(body).digest());
}

/** Returns the content of a list if everything in it is right and the account has signed it. */
export async function readDeviceList(
  body: string,
  signature: Bytes,
  owner: AccountKeys,
): Promise<DeviceList | undefined> {
  const list = parse(body);
  if (
    !list ||
    list.user !== owner.username ||
    !isSame(list.account.identityKey, owner.identityKey) ||
    !isSame(list.account.signingKey, owner.signingKey) ||
    (list.number === 1) !== (list.prev === null) ||
    list.at > Date.now() + MAX_AHEAD_MS
  ) {
    return undefined;
  }
  const { devices } = list;
  const keys = devices.flatMap(({ identityKey, signingKey }) => [identityKey, signingKey]);
  if (
    new Set(keys.map((key) => Buffer.from(key).toString('hex'))).size !== keys.length ||
    !devices.some(({ id }) => isSame(id, deviceIdOf(owner.identityKey, owner.signingKey))) ||
    !devices.every((one) => isSame(one.id, deviceIdOf(one.identityKey, one.signingKey))) ||
    !(await areValidPublicKeys(list.recovery ? [...keys, list.recovery] : keys)) ||
    !(await verifySignature(owner.signingKey, 'deviceList', signature, utf8(body)))
  ) {
    return undefined;
  }
  // The device itself agrees to belong to this account. Otherwise anyone could list anyone's.
  const claim = new Uint8Array(Buffer.concat([owner.signingKey, utf8(owner.username)]));
  const checks = devices.flatMap(({ signingKey, identityKey, identityKeySignature, proof }) => [
    verifySignature(signingKey, 'identityKey', identityKeySignature, identityKey),
    verifySignature(signingKey, 'deviceProof', proof, claim),
  ]);
  return (await Promise.all(checks)).every(Boolean) ? list : undefined;
}

/**
 * Whether new keys for an account were signed with the recovery key that its last list announced.
 * The list was checked when it was saved.
 */
export async function isRecovery(
  last: string,
  { username, identityKey, signingKey }: AccountKeys,
  signature: Bytes,
): Promise<boolean> {
  const recovery = parse(last)?.recovery;
  if (!recovery) return false;
  // The same bytes as in packages/crypto/src/recovery.ts.
  const claim = Buffer.concat([deviceListHash(last), identityKey, signingKey, utf8(username)]);
  return verifySignature(recovery, 'recovery', signature, new Uint8Array(claim));
}

function parse(body: string): DeviceList | undefined {
  try {
    const json: unknown = JSON.parse(body);
    // With a field twice, two programs could read two different lists from one signed text.
    if (JSON.stringify(json) !== body) return undefined;
    return deviceListBodySchema.safeParse(json).data;
  } catch {
    return undefined;
  }
}

const utf8 = (text: string) => new TextEncoder().encode(text);
const isSame = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;
