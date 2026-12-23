/** Encrypted message format, version 1. The layout is documented in docs/MESSAGE_FORMAT.md. */
import { type Encrypted, IV_BYTES, TAG_BYTES, decrypt, encrypt } from './aes-gcm.ts';
import { type Bytes, concatBytes, fromUtf8, utf8 } from './bytes.ts';
import { DecryptionError, InvalidMessageError } from './errors.ts';

export const PROTOCOL_VERSION = 1;

const MESSAGE_ID_BYTES = 16;
const TIMESTAMP_BYTES = 8;
const MAX_USER_ID_BYTES = 255;

export interface Participants {
  senderId: string;
  recipientId: string;
}

/** Readable by the server, but authenticated: changing it makes decryption fail. */
export interface MessageHeader extends Participants {
  version: typeof PROTOCOL_VERSION;
  /** 16 random bytes. Store the IDs you have seen, and drop repeats to stop replays. */
  messageId: Bytes;
  /** The sender's clock, in milliseconds since 1970. */
  sentAt: number;
}

export interface OpenedMessage {
  header: MessageHeader;
  text: string;
}

export interface ParsedMessage extends Encrypted {
  header: MessageHeader;
  /** The exact header bytes, used as AAD. */
  headerBytes: Bytes;
}

/** Encrypts text and returns the complete message, ready to send. */
export async function sealMessage(
  key: CryptoKey,
  participants: Participants,
  text: string,
): Promise<Bytes> {
  const headerBytes = encodeHeader({
    ...participants,
    version: PROTOCOL_VERSION,
    messageId: crypto.getRandomValues(new Uint8Array(MESSAGE_ID_BYTES)),
    sentAt: Date.now(),
  });
  const { iv, ciphertext } = await encrypt(key, utf8(text), headerBytes);
  return concatBytes(headerBytes, iv, ciphertext);
}

/**
 * Decrypts a message and checks it is from and to the expected people. The check matters
 * because both sides share one key, so a server could send your own message back to you.
 *
 * Throws InvalidMessageError if the format is wrong, or DecryptionError if the message was
 * modified, uses another key, or is for other participants. It does not detect replays.
 */
export async function openMessage(
  key: CryptoKey,
  expected: Participants,
  message: Bytes,
): Promise<OpenedMessage> {
  const parsed = parseMessage(message);
  const plaintext = await decrypt(key, parsed, parsed.headerBytes);
  const { header } = parsed;
  if (header.senderId !== expected.senderId || header.recipientId !== expected.recipientId) {
    throw new DecryptionError('Message is not from and to the expected participants');
  }
  return { header, text: fromUtf8(plaintext) };
}

/** Splits a message into its parts. Internal: nothing in the result is authenticated yet. */
export function parseMessage(message: Bytes): ParsedMessage {
  let offset = 0;
  const read = (length: number): Bytes => {
    if (offset + length > message.length) throw new InvalidMessageError('Message is too short');
    return message.slice(offset, (offset += length));
  };
  const readUserId = (): string => {
    const [length = 0] = read(1);
    if (length === 0) throw new InvalidMessageError('User ID is empty');
    try {
      return fromUtf8(read(length));
    } catch (cause) {
      if (cause instanceof InvalidMessageError) throw cause;
      throw new InvalidMessageError('User ID is not valid UTF-8', { cause });
    }
  };

  const [version] = read(1);
  if (version !== PROTOCOL_VERSION) {
    throw new InvalidMessageError(`Unsupported message version: ${String(version)}`);
  }
  const messageId = read(MESSAGE_ID_BYTES);
  const sentAt = Number(new DataView(read(TIMESTAMP_BYTES).buffer).getBigUint64(0));
  if (!Number.isSafeInteger(sentAt)) throw new InvalidMessageError('Timestamp is out of range');
  const senderId = readUserId();
  const recipientId = readUserId();
  const headerBytes = message.slice(0, offset);

  const iv = read(IV_BYTES);
  const ciphertext = message.slice(offset);
  if (ciphertext.length < TAG_BYTES) throw new InvalidMessageError('Message is too short');

  return {
    header: { version, messageId, sentAt, senderId, recipientId },
    headerBytes,
    iv,
    ciphertext,
  };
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
  );
}

function encodeUserId(id: string): Bytes {
  const bytes = utf8(id);
  // The round trip rejects broken Unicode, which would let two different IDs encode the same.
  if (bytes.length === 0 || bytes.length > MAX_USER_ID_BYTES || fromUtf8(bytes) !== id) {
    throw new RangeError('User IDs must be 1 to 255 bytes of valid text');
  }
  return concatBytes(new Uint8Array([bytes.length]), bytes);
}
