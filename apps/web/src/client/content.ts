/** What is inside the encryption. The server cannot tell these apart, except by size and timing. */
export type Content =
  | TextContent
  /** The recipient's device has saved these messages. */
  | ({ type: 'receipt'; ids: string[] } & InGroup)
  /** The recipient has seen these messages. */
  | ({ type: 'read'; ids: string[] } & InGroup)
  | MessageChange
  /** "Request" asks to be a contact, "accept" agrees. Writing a message says both without words. */
  | { type: 'contact'; action: 'request' | 'accept' }
  | { type: 'profile'; name: string; about: string }
  /** Changes to a group, oldest first. */
  | { type: 'group-log'; group: string; changes: SignedChange[] }
  /** Asks for all changes to a group, because some are missing. */
  | { type: 'group-sync'; group: string }
  /** Something this version does not know, probably from a newer one. Never sent. */
  | { type: 'unsupported' };

export type TextContent = {
  type: 'text';
  text: string;
  /** The message this answers. */
  replyTo?: string;
  isForwarded?: true;
  /** Only in groups, where every member gets a copy with a message ID of its own. */
  id?: string;
} & InGroup;

/** Something that changes an earlier message. */
export type MessageChange = { id: string } & InGroup &
  (
    | { type: 'edit'; text: string; version: number }
    | { type: 'delete' }
    | { type: 'reaction'; emoji: string | null }
    | { type: 'pin'; isPinned: boolean }
  );

interface InGroup {
  /** Left out in a chat between two people. */
  in?: GroupContext;
}

export interface GroupContext {
  group: string;
  /** The newest change to the group that the sender knew about. */
  head: string;
}

/** One change to a group, as it travels. What the body says is in groups.ts. */
export interface SignedChange {
  /** JSON. Signed exactly as written. */
  body: string;
  /** Base64. */
  signature: string;
}

export const LIMITS = { name: 48, about: 160, changesPerMessage: 100 } as const;

export const HEX_ID = /^[0-9a-f]{32}$/;
const HASH = /^[0-9a-f]{64}$/;
/** In a chat the ID of a message, and in a group its author and the ID they chose. */
const MESSAGE = /^([a-z0-9_]{3,32}:)?[0-9a-f]{32}$/;
/** One emoji, however many characters it is made of. */
export const EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v');

export function encodeContent(content: Content): string {
  return JSON.stringify(content);
}

/** Without characters that are invisible or turn the text around, which could imitate other names. */
export function cleanLine(text: string, maxLength: number): string {
  const visible = text.replace(
    /[\p{Cc}\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/gu,
    ' ',
  );
  return Array.from(visible.replace(/\s+/g, ' ').trim()).slice(0, maxLength).join('');
}

/**
 * Checks everything, because the other user's app may be faulty or malicious. Never throws: the
 * message was genuine, so it has to be saved with the new ratchet state, whatever is in it.
 */
export function decodeContent(json: string): Content {
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value === 'object' && value !== null) {
      return decode(value as Record<string, unknown>) ?? { type: 'unsupported' };
    }
  } catch {
    // Not JSON.
  }
  return { type: 'unsupported' };
}

function decode(value: Record<string, unknown>): Content | undefined {
  const { type, text, ids, id, group } = value;
  const context = decodeContext(value['in']);
  // Never read as part of a private chat what was meant for a group.
  if (context === null) return undefined;
  const inGroup = context ? { in: context } : {};

  switch (type) {
    case 'text': {
      if (typeof text !== 'string') return undefined;
      const { replyTo, isForwarded } = value;
      if (context && !matches(HEX_ID, id)) return undefined;
      return {
        type,
        text,
        ...(matches(MESSAGE, replyTo) ? { replyTo } : {}),
        ...(isForwarded === true ? { isForwarded } : {}),
        ...(context && matches(HEX_ID, id) ? { id } : {}),
        ...inGroup,
      };
    }
    case 'receipt':
    case 'read':
      if (!Array.isArray(ids)) return undefined;
      return { type, ids: ids.filter((item) => typeof item === 'string'), ...inGroup };
    case 'edit': {
      const { version } = value;
      if (!matches(MESSAGE, id) || typeof text !== 'string') return undefined;
      if (!Number.isSafeInteger(version) || Number(version) < 1) return undefined;
      return { type, id, text, version: Number(version), ...inGroup };
    }
    case 'delete':
      return matches(MESSAGE, id) ? { type, id, ...inGroup } : undefined;
    case 'reaction': {
      const { emoji } = value;
      if (!matches(MESSAGE, id) || (emoji !== null && !matches(EMOJI, emoji))) return undefined;
      return { type, id, emoji, ...inGroup };
    }
    case 'pin': {
      const { isPinned } = value;
      if (!matches(MESSAGE, id) || typeof isPinned !== 'boolean') return undefined;
      return { type, id, isPinned, ...inGroup };
    }
    case 'contact': {
      const { action } = value;
      return action === 'request' || action === 'accept' ? { type, action } : undefined;
    }
    case 'profile': {
      const { name, about } = value;
      if (typeof name !== 'string' || typeof about !== 'string') return undefined;
      return {
        type,
        name: cleanLine(name, LIMITS.name),
        about: cleanLine(about, LIMITS.about),
      };
    }
    case 'group-sync':
      return matches(HEX_ID, group) ? { type, group } : undefined;
    case 'group-log': {
      const { changes } = value;
      if (!matches(HEX_ID, group) || !Array.isArray(changes)) return undefined;
      if (changes.length > LIMITS.changesPerMessage) return undefined;
      const signed = changes.flatMap((change: unknown) => {
        const { body, signature } = (change ?? {}) as Record<string, unknown>;
        return typeof body === 'string' && typeof signature === 'string'
          ? [{ body, signature }]
          : [];
      });
      return { type, group, changes: signed };
    }
    default:
      return undefined;
  }
}

/** Undefined without a group, and null if it is not valid. */
function decodeContext(value: unknown): GroupContext | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) return null;
  const { group, head } = value as Record<string, unknown>;
  return matches(HEX_ID, group) && matches(HASH, head) ? { group, head } : null;
}

const matches = (pattern: RegExp, value: unknown): value is string =>
  typeof value === 'string' && pattern.test(value);
