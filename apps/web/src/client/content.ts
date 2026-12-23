/** What is inside the encryption. The server cannot tell these apart, except by size. */
export type Content =
  | { type: 'text'; text: string }
  /** The recipient's device has saved these messages. */
  | { type: 'receipt'; ids: string[] }
  /** Something this version does not know, probably from a newer one. Never sent. */
  | { type: 'unsupported' };

export function encodeContent(content: Content): string {
  return JSON.stringify(content);
}

/**
 * Checks everything, because the other user's app may be faulty or malicious. Never throws: the
 * message was genuine, so it has to be saved with the new ratchet state, whatever is in it.
 */
export function decodeContent(json: string): Content {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { type: 'unsupported' };
  }
  if (typeof value === 'object' && value !== null && 'type' in value) {
    if (value.type === 'text' && 'text' in value && typeof value.text === 'string') {
      return { type: 'text', text: value.text };
    }
    if (value.type === 'receipt' && 'ids' in value && Array.isArray(value.ids)) {
      return { type: 'receipt', ids: value.ids.filter((id) => typeof id === 'string') };
    }
  }
  return { type: 'unsupported' };
}
