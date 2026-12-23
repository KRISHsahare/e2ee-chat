import { InvalidMessageError } from '@e2ee-chat/crypto';

/** What is inside the encryption. The server cannot tell these apart, except by size. */
export type Content =
  | { type: 'text'; text: string }
  /** The recipient's device has saved these messages. */
  | { type: 'receipt'; ids: string[] };

export function encodeContent(content: Content): string {
  return JSON.stringify(content);
}

/** Checks everything, because the other user's app may be faulty or malicious. */
export function decodeContent(json: string): Content {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (cause) {
    throw new InvalidMessageError('The content is not valid', { cause });
  }
  if (typeof value === 'object' && value !== null && 'type' in value) {
    if (value.type === 'text' && 'text' in value && typeof value.text === 'string') {
      return { type: 'text', text: value.text };
    }
    if (value.type === 'receipt' && 'ids' in value && Array.isArray(value.ids)) {
      return { type: 'receipt', ids: value.ids.filter((id) => typeof id === 'string') };
    }
  }
  throw new InvalidMessageError('The content is not valid');
}
