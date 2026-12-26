/**
 * The signed list of an account's devices. Only the first device signs it, with the key that is the
 * identity of the account, so contacts and devices trust the list because they trust that one.
 * Described in docs/MULTIDEVICE_ARCHITECTURE.md. The server checks the same, but nobody relies on it.
 */
import { type Bytes, concatBytes, equalBytes, utf8 } from './bytes.ts';
import { InvalidMessageError, InvalidSignatureError } from './errors.ts';
import type { PublicIdentity, SignedIdentity } from './handshake.ts';
import { importEcdhPublicKey, importSigningPublicKey } from './keys.ts';
import { sign, verify } from './signatures.ts';

const VERSION = 1;
const MAX_DEVICES = 10;
const DEVICE_ID_BYTES = 16;
const HASH_BYTES = 32;
const PUBLIC_KEY_BYTES = 65;
const SIGNATURE_BYTES = 64;
/** Clocks are not exact. A list from far ahead would seem fresh for too long. */
const MAX_AHEAD_MS = 24 * 60 * 60_000;

/** Whose list it is. The identity of the account is that of its first device. */
export interface ListOwner {
  username: string;
  identity: PublicIdentity;
}

export interface ListedDevice {
  identity: SignedIdentity;
  /** Made by the device itself, so that nobody can put someone else's into their list. */
  proof: Bytes;
  addedAt: number;
}

export interface DeviceList {
  /** Goes up with every list. */
  number: number;
  /** The hash of the list before. */
  previous: Bytes | null;
  at: number;
  /** The public key that may move the account to a new first device, see recovery.ts. */
  recovery: Bytes | null;
  devices: (ListedDevice & { id: string })[];
}

/** The list exactly as it was signed, because the signature covers these characters. */
export interface SignedDeviceList {
  body: string;
  signature: Bytes;
}

/** 32 hex digits that follow from both keys, so nobody can choose them. */
export async function deviceIdOf({ identityKey, signingKey }: PublicIdentity): Promise<string> {
  const digest = await hash('device-id', concatBytes(identityKey, signingKey));
  return toHex(digest.slice(0, DEVICE_ID_BYTES));
}

/** The signature with which a device agrees to belong to an account. */
export async function proveDevice(
  privateKey: CryptoKey,
  username: string,
  accountKey: Bytes,
): Promise<Bytes> {
  return sign(privateKey, 'deviceProof', claimOf(username, accountKey));
}

/** Throws InvalidSignatureError if the device did not sign its keys, or not for this account. */
export async function checkDevice(
  owner: ListOwner,
  { identity, proof }: Pick<ListedDevice, 'identity' | 'proof'>,
): Promise<void> {
  const signingKey = await importSigningPublicKey(identity.signingKey);
  await importEcdhPublicKey(identity.identityKey);
  const claim = claimOf(owner.username, owner.identity.signingKey);
  const checks = await Promise.all([
    verify(signingKey, 'ecdhPublicKey', identity.identityKeySignature, identity.identityKey),
    verify(signingKey, 'deviceProof', proof, claim),
  ]);
  if (!checks.every(Boolean)) {
    throw new InvalidSignatureError('A device has not agreed to belong to this account');
  }
}

export async function signDeviceList(
  privateKey: CryptoKey,
  { username, identity }: ListOwner,
  list: {
    number: number;
    previous: SignedDeviceList | null;
    at: number;
    recovery?: Bytes | null;
    devices: ListedDevice[];
  },
): Promise<SignedDeviceList> {
  const body = JSON.stringify({
    v: VERSION,
    user: username,
    number: list.number,
    prev: list.previous && toBase64(await deviceListHash(list.previous.body)),
    at: list.at,
    account: {
      identityKey: toBase64(identity.identityKey),
      signingKey: toBase64(identity.signingKey),
    },
    recovery: list.recovery ? toBase64(list.recovery) : null,
    devices: await Promise.all(
      list.devices.map(async (device) => ({
        id: await deviceIdOf(device.identity),
        identityKey: toBase64(device.identity.identityKey),
        signingKey: toBase64(device.identity.signingKey),
        identityKeySignature: toBase64(device.identity.identityKeySignature),
        proof: toBase64(device.proof),
        addedAt: device.addedAt,
      })),
    ),
  });
  return { body, signature: await sign(privateKey, 'deviceList', utf8(body)) };
}

/**
 * Checks everything in a list and returns it. Whether it is newer than the last one is up to the
 * caller. Throws InvalidMessageError, InvalidPublicKeyError or InvalidSignatureError.
 */
export async function openDeviceList(
  owner: ListOwner,
  { body, signature }: SignedDeviceList,
): Promise<DeviceList> {
  const list = parse(body);
  const { account, recovery, devices } = list;
  const keys = devices.flatMap(({ identity }) => [identity.identityKey, identity.signingKey]);
  const ids = await Promise.all(devices.map(({ identity }) => deviceIdOf(identity)));
  const isConsistent =
    list.user === owner.username &&
    equalBytes(account.identityKey, owner.identity.identityKey) &&
    equalBytes(account.signingKey, owner.identity.signingKey) &&
    (list.number === 1) === (list.previous === null) &&
    list.at <= Date.now() + MAX_AHEAD_MS &&
    devices.length <= MAX_DEVICES &&
    new Set(keys.map(toHex)).size === keys.length &&
    devices.every(({ id }, index) => id === ids[index]) &&
    ids.includes(await deviceIdOf(owner.identity));
  if (!isConsistent) throw new InvalidMessageError('The list of devices is not consistent');
  if (recovery) await importSigningPublicKey(recovery);
  const accountKey = await importSigningPublicKey(owner.identity.signingKey);
  if (!(await verify(accountKey, 'deviceList', signature, utf8(body)))) {
    throw new InvalidSignatureError('The list of devices was not signed by the account');
  }
  await Promise.all(devices.map((device) => checkDevice(owner, device)));
  const { number, previous, at } = list;
  return { number, previous, at, recovery, devices };
}

/** Whose list it claims to be. Only true once openDeviceList accepts it for this identity. */
export function accountInList({ body }: SignedDeviceList): PublicIdentity {
  return parse(body).account;
}

/** What the next list refers to. The signature is not part of it, as one text can have several. */
export async function deviceListHash(body: string): Promise<Bytes> {
  return hash('device-list', utf8(body));
}

/** Reads exactly the fields that exist, each once, so no two programs can read it differently. */
function parse(body: string) {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    throw invalid();
  }
  if (JSON.stringify(value) !== body) throw invalid();
  const list = fieldsOf(value, [
    'v',
    'user',
    'number',
    'prev',
    'at',
    'account',
    'recovery',
    'devices',
  ]);
  const account = fieldsOf(list['account'], ['identityKey', 'signingKey']);
  const devices = list['devices'];
  if (list['v'] !== VERSION || !Array.isArray(devices)) throw invalid();
  return {
    user: list['user'],
    number: numberOf(list['number'], 1),
    previous: list['prev'] === null ? null : bytesOf(list['prev'], HASH_BYTES),
    at: numberOf(list['at'], 0),
    account: {
      identityKey: bytesOf(account['identityKey'], PUBLIC_KEY_BYTES),
      signingKey: bytesOf(account['signingKey'], PUBLIC_KEY_BYTES),
    },
    recovery: list['recovery'] === null ? null : bytesOf(list['recovery'], PUBLIC_KEY_BYTES),
    devices: devices.map((one: unknown) => {
      const { id, addedAt, ...keys } = fieldsOf(one, [
        'id',
        'identityKey',
        'signingKey',
        'identityKeySignature',
        'proof',
        'addedAt',
      ]);
      return {
        id: String(id),
        identity: {
          identityKey: bytesOf(keys['identityKey'], PUBLIC_KEY_BYTES),
          signingKey: bytesOf(keys['signingKey'], PUBLIC_KEY_BYTES),
          identityKeySignature: bytesOf(keys['identityKeySignature'], SIGNATURE_BYTES),
        },
        proof: bytesOf(keys['proof'], SIGNATURE_BYTES),
        addedAt: numberOf(addedAt, 0),
      };
    }),
  };
}

const invalid = () => new InvalidMessageError('This is not a list of devices');

function fieldsOf(value: unknown, names: string[]): Record<string, unknown> {
  const isRight =
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length === names.length &&
    names.every((name) => Object.hasOwn(value, name));
  if (!isRight) throw invalid();
  return value as Record<string, unknown>;
}

function numberOf(value: unknown, min: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < min) throw invalid();
  return value as number;
}

function bytesOf(value: unknown, length: number): Bytes {
  if (typeof value !== 'string') throw invalid();
  let bytes: Bytes;
  try {
    bytes = Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
  } catch {
    throw invalid();
  }
  if (bytes.length !== length || toBase64(bytes) !== value) throw invalid();
  return bytes;
}

/** The key has a fixed length, so the name after it cannot be mistaken for a part of it. */
const claimOf = (username: string, accountKey: Bytes) => concatBytes(accountKey, utf8(username));

async function hash(purpose: string, data: Bytes): Promise<Bytes> {
  const labelled = concatBytes(utf8(`e2ee-chat/v1/hash/${purpose}\0`), data);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', labelled));
}

const toBase64 = (bytes: Bytes) => btoa(String.fromCharCode(...bytes));
export const toHex = (bytes: Bytes) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
export const fromHex = (hex: string): Bytes =>
  Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16));
