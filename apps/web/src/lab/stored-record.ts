import { type Bytes, readUnverifiedHeader } from '@e2ee-chat/crypto';
import { contentSize, encodeContent } from '../client/content.ts';

const TAG_BYTES = 16;

/** A row of the server's messages table. A test compares these columns with the real database. */
export interface StoredRecord {
  seq: number;
  id: string;
  sender_id: number;
  recipient_id: number;
  payload: Bytes;
  queued_at: number;
  device_id: number;
}

export function storeOnServer(message: Bytes, seq: number): StoredRecord {
  return {
    seq,
    id: crypto.randomUUID(),
    // The numbers point to the users table, which holds the usernames.
    sender_id: 1,
    recipient_id: 2,
    payload: message,
    queued_at: Date.now(),
    device_id: 2,
  };
}

/** Everything the server can read inside a payload, without any key. */
export function readableParts({ payload }: StoredRecord) {
  return readUnverifiedHeader(payload);
}

/** Where the encrypted text starts. The app wraps the text in a small JSON object and pads it. */
export function ciphertextStart(message: Bytes, text: string): number {
  return message.length - paddedSize(text) - TAG_BYTES;
}

export const paddedSize = (text: string): number =>
  new TextEncoder().encode(encodeContent({ type: 'text', text })).length;

/** How much of it is padding. */
export const paddingOf = (text: string): number =>
  paddedSize(text) - contentSize({ type: 'text', text });
