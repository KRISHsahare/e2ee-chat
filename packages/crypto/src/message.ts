/**
 * Encrypted message formats: version 3 between two users, and version 4 between two devices. The layout is
 * documented in docs/MESSAGE_FORMAT.md.
 */
import { type Encrypted, IV_BYTES, TAG_BYTES, decrypt, encrypt } from './aes-gcm.ts';
import { type Bytes, concatBytes, fromUtf8, utf8 } from './bytes.ts';
import { deviceIdOf, fromHex, toHex } from './device-list.ts';
import { DecryptionError, InvalidMessageError, UnknownVersionError } from './errors.ts';
import { type Handshake, type PublicIdentity, SESSION_ID_BYTES } from './handshake.ts';
import {
  type RatchetHeader,
  type RatchetState,
  nextSendingKey,
  receivingKeyFor,
} from './ratchet.ts';

/** What is sent to accounts that have no signed list of devices. */
export const PROTOCOL_VERSION = 3;
const DEVICE_VERSION = 4;
export type MessageVersion = typeof PROTOCOL_VERSION | typeof DEVICE_VERSION;

const TYPE_HANDSHAKE = 1;
const TYPE_SESSION = 2;
const MESSAGE_ID_BYTES = 16;
const DEVICE_ID_BYTES = 16;
const TIMESTAMP_BYTES = 8;
const MAX_USER_ID_BYTES = 255;
const PUBLIC_KEY_BYTES = 65;
const SIGNATURE_BYTES = 64;
const UINT32_BYTES = 4;

export interface Participants {
  senderId: string;
  recipientId: string;
}

/** Who a message is from and to. The identity keys are authenticated but not sent. */
export interface MessageContext extends Participants {
  sender: PublicIdentity;
  recipient: PublicIdentity;
  /** The keys of both devices. With them, the message has format 4, and the ones above are the accounts'. */
  devices?: { sender: PublicIdentity; recipient: PublicIdentity };
}

/**
 * How the recipient finds the session. A sender includes the whole handshake until it hears back,
 * and only the session ID after that.
 */
export type SessionReference =
  { type: 'handshake'; handshake: Handshake } | { type: 'session'; sessionId: Bytes };

/** Readable by the server, but authenticated: changing it makes decryption fail. */
export interface MessageHeader extends Participants {
  version: MessageVersion;
  /** 16 random bytes. Store the IDs you have seen, and drop repeats to stop replays. */
  messageId: Bytes;
  /** The sender's clock, in milliseconds since 1970. */
  sentAt: number;
  /** The IDs of both devices. Only in format 4. */
  devices?: { sender: string; recipient: string };
  session: SessionReference;
  /** Which key of the session was used. */
  ratchet: RatchetHeader;
}

export interface SealedMessage {
  /** The complete message, ready to send. */
  message: Bytes;
  /** Save this before sending, so the key can never be used for another message. */
  state: RatchetState;
}

export interface OpenedMessage {
  header: MessageHeader;
  text: string;
  /** Save this together with the text. It can no longer open this message. */
  state: RatchetState;
}

export interface ParsedMessage extends Encrypted {
  header: MessageHeader;
  /** The exact header bytes. */
  headerBytes: Bytes;
}

/**
 * Encrypts text with the session's next key. The copies of one message for several devices can get
 * the same ID.
 */
export async function sealMessage(
  state: RatchetState,
  context: MessageContext,
  session: SessionReference,
  text: string,
  messageId: Bytes = crypto.getRandomValues(new Uint8Array(MESSAGE_ID_BYTES)),
): Promise<SealedMessage> {
  if (messageId.length !== MESSAGE_ID_BYTES) throw new RangeError('Message IDs must be 16 bytes');
  const devices = await deviceIdsOf(context);
  const next = await nextSendingKey(state);
  const headerBytes = encodeHeader({
    version: devices ? DEVICE_VERSION : PROTOCOL_VERSION,
    messageId,
    sentAt: Date.now(),
    senderId: context.senderId,
    recipientId: context.recipientId,
    ...(devices ? { devices } : {}),
    session,
    ratchet: next.header,
  });
  const aad = associatedData(headerBytes, context);
  const { iv, ciphertext } = await encrypt(next.messageKey, utf8(text), aad);
  return { message: concatBytes(headerBytes, iv, ciphertext), state: next.state };
}

/**
 * Decrypts a message and checks it is from and to the expected people.
 *
 * Throws InvalidMessageError or InvalidPublicKeyError if the format is wrong, or DecryptionError
 * if the message was modified, was opened before, uses another key, or is for other participants.
 * Then there is no new state, and the old one is still valid.
 */
export async function openMessage(
  state: RatchetState,
  expected: MessageContext,
  message: Bytes,
): Promise<OpenedMessage> {
  const parsed = parseMessage(message);
  const { header } = parsed;
  const { messageKey, commit } = await receivingKeyFor(state, header.ratchet);
  const aad = associatedData(parsed.headerBytes, expected);
  const plaintext = await decrypt(messageKey, parsed, aad);
  const devices = await deviceIdsOf(expected);
  if (
    header.senderId !== expected.senderId ||
    header.recipientId !== expected.recipientId ||
    header.devices?.sender !== devices?.sender ||
    header.devices?.recipient !== devices?.recipient
  ) {
    throw new DecryptionError('Message is not from and to the expected participants');
  }
  return { header, text: decodeText(plaintext, 'Text'), state: await commit() };
}

/**
 * Reads the header without a key, to find out which session is needed. Nothing in it can be
 * trusted until openMessage succeeds.
 */
export function readUnverifiedHeader(message: Bytes): MessageHeader {
  return parseMessage(message).header;
}

/** Splits a message into its parts. Nothing in the result is authenticated yet. */
export function parseMessage(message: Bytes): ParsedMessage {
  let offset = 0;
  const read = (length: number): Bytes => {
    if (offset + length > message.length) throw new InvalidMessageError('Message is too short');
    return message.slice(offset, (offset += length));
  };
  const readByte = (): number => read(1)[0] ?? 0;
  const readUint32 = (): number => new DataView(read(UINT32_BYTES).buffer).getUint32(0);
  const readUserId = (): string => {
    const length = readByte();
    if (length === 0) throw new InvalidMessageError('User ID is empty');
    return decodeText(read(length), 'User ID');
  };
  const readHandshake = (): Handshake => {
    const identity = {
      identityKey: read(PUBLIC_KEY_BYTES),
      signingKey: read(PUBLIC_KEY_BYTES),
      identityKeySignature: read(SIGNATURE_BYTES),
    };
    const ephemeralKey = read(PUBLIC_KEY_BYTES);
    const signedPrekeyId = readUint32();
    const hasOneTimePrekey = readByte();
    if (hasOneTimePrekey > 1) throw new InvalidMessageError('Invalid one-time prekey flag');
    const oneTimePrekeyId = hasOneTimePrekey ? readUint32() : null;
    return { identity, ephemeralKey, signedPrekeyId, oneTimePrekeyId };
  };
  const readSession = (): SessionReference => {
    const type = readByte();
    if (type === TYPE_HANDSHAKE) return { type: 'handshake', handshake: readHandshake() };
    if (type === TYPE_SESSION) return { type: 'session', sessionId: read(SESSION_ID_BYTES) };
    throw new InvalidMessageError(`Unknown message type: ${String(type)}`);
  };

  const version = readByte();
  if (version !== PROTOCOL_VERSION && version !== DEVICE_VERSION) {
    const UnsupportedError = version > DEVICE_VERSION ? UnknownVersionError : InvalidMessageError;
    throw new UnsupportedError(`Unsupported message version: ${String(version)}`);
  }
  const messageId = read(MESSAGE_ID_BYTES);
  const sentAt = Number(new DataView(read(TIMESTAMP_BYTES).buffer).getBigUint64(0));
  if (!Number.isSafeInteger(sentAt)) throw new InvalidMessageError('Timestamp is out of range');
  const senderId = readUserId();
  const recipientId = readUserId();
  const devices =
    version === DEVICE_VERSION
      ? { sender: toHex(read(DEVICE_ID_BYTES)), recipient: toHex(read(DEVICE_ID_BYTES)) }
      : undefined;
  const session = readSession();
  const ratchet = {
    ratchetKey: read(PUBLIC_KEY_BYTES),
    counter: readUint32(),
    previousCount: readUint32(),
  };
  const headerBytes = message.slice(0, offset);

  const iv = read(IV_BYTES);
  const ciphertext = message.slice(offset);
  if (ciphertext.length < TAG_BYTES) throw new InvalidMessageError('Message is too short');

  return {
    header: {
      version,
      messageId,
      sentAt,
      senderId,
      recipientId,
      ...(devices ? { devices } : {}),
      session,
      ratchet,
    },
    headerBytes,
    iv,
    ciphertext,
  };
}

async function deviceIdsOf({ devices }: MessageContext) {
  if (!devices) return undefined;
  const [sender, recipient] = await Promise.all([
    deviceIdOf(devices.sender),
    deviceIdOf(devices.recipient),
  ]);
  return { sender, recipient };
}

/**
 * The header, then the public keys of both users, and in format 4 those of both devices. Binding the
 * keys means decryption fails if the two sides disagree about who is talking. All keys have a fixed
 * length and the version is in the header, so there is only one way to split the result.
 */
function associatedData(headerBytes: Bytes, { sender, recipient, devices }: MessageContext): Bytes {
  const parties = [sender, recipient, ...(devices ? [devices.sender, devices.recipient] : [])];
  const keys = parties.flatMap(({ identityKey, signingKey }) => [identityKey, signingKey]);
  if (keys.some((key) => key.length !== PUBLIC_KEY_BYTES)) {
    throw new RangeError('Identity keys must be 65 bytes');
  }
  return concatBytes(headerBytes, ...keys);
}

function encodeHeader(header: MessageHeader): Bytes {
  const sentAt = new Uint8Array(TIMESTAMP_BYTES);
  new DataView(sentAt.buffer).setBigUint64(0, BigInt(header.sentAt));
  return concatBytes(
    new Uint8Array([header.version]),
    header.messageId,
    sentAt,
    encodeUserId(header.senderId),
    encodeUserId(header.recipientId),
    ...(header.devices ? [fromHex(header.devices.sender), fromHex(header.devices.recipient)] : []),
    encodeSession(header.session),
    header.ratchet.ratchetKey,
    encodeUint32(header.ratchet.counter),
    encodeUint32(header.ratchet.previousCount),
  );
}

function encodeSession(session: SessionReference): Bytes {
  if (session.type === 'session') {
    return concatBytes(new Uint8Array([TYPE_SESSION]), session.sessionId);
  }
  const { identity, ephemeralKey, signedPrekeyId, oneTimePrekeyId } = session.handshake;
  return concatBytes(
    new Uint8Array([TYPE_HANDSHAKE]),
    identity.identityKey,
    identity.signingKey,
    identity.identityKeySignature,
    ephemeralKey,
    encodeUint32(signedPrekeyId),
    oneTimePrekeyId === null
      ? new Uint8Array([0])
      : concatBytes(new Uint8Array([1]), encodeUint32(oneTimePrekeyId)),
  );
}

function encodeUint32(value: number): Bytes {
  const bytes = new Uint8Array(UINT32_BYTES);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}

function encodeUserId(id: string): Bytes {
  const bytes = utf8(id);
  // The round trip rejects broken Unicode, which would let two different IDs encode the same.
  if (bytes.length === 0 || bytes.length > MAX_USER_ID_BYTES || fromUtf8(bytes) !== id) {
    throw new RangeError('User IDs must be 1 to 255 bytes of valid text');
  }
  return concatBytes(new Uint8Array([bytes.length]), bytes);
}

function decodeText(bytes: Bytes, what: string): string {
  try {
    return fromUtf8(bytes);
  } catch (cause) {
    throw new InvalidMessageError(`${what} is not valid UTF-8`, { cause });
  }
}
