/** What is inside the encryption. The server cannot tell these apart, except by size and timing. */
export type Content =
  | TextContent
  | FileContent
  /** The recipient's device has saved these messages. */
  | ({ type: 'receipt'; ids: string[] } & InGroup)
  /** The recipient has seen these messages. */
  | ({ type: 'read'; ids: string[] } & InGroup)
  | MessageChange
  /**
   * How long messages in this chat stay from now on. Every message says it again for itself, so this
   * only decides about new ones.
   */
  | ({ type: 'timer'; expiresIn: number | null; at: number } & InGroup)
  /** "Request" asks to be a contact, "accept" agrees. Writing a message says both without words. */
  | { type: 'contact'; action: 'request' | 'accept' }
  | { type: 'profile'; name: string; about: string }
  /** Changes to a group, oldest first. */
  | { type: 'group-log'; group: string; changes: SignedChange[] }
  /** Asks for all changes to a group, because some are missing. */
  | { type: 'group-sync'; group: string }
  /** Something this version does not know, probably from a newer one. Never sent. */
  | { type: 'unsupported' };

export type TextContent = { type: 'text' } & MessageFields;

/** A file that lies encrypted on the server. The text is what the sender wrote about it. */
export type FileContent = { type: 'file'; file: FileReference } & MessageFields;

type MessageFields = {
  text: string;
  /** The message this answers. */
  replyTo?: string;
  isForwarded?: true;
  /** Seconds until each device deletes it: the author's after sending, others after reading. */
  expiresIn?: number;
  /** Only in groups, where every member gets a copy with a message ID of its own. */
  id?: string;
} & InGroup;

export const FILE_KINDS = ['image', 'video', 'audio', 'voice', 'document'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/**
 * How to get and open a file. Everything about it is claimed by the sender, so what it really is
 * gets decided by its content, and only after decrypting it.
 */
export interface FileReference {
  /** Base64. Lets the holder fetch the encrypted file from the server. */
  token: string;
  /** Base64. The key and the hash from packages/crypto/src/attachment.ts. */
  secret: string;
  hash: string;
  /** Of the content, in bytes. */
  size: number;
  name: string;
  kind: FileKind;
  /** Of pictures and videos, in pixels. */
  width?: number;
  height?: number;
  /** Of sound and videos, in milliseconds. */
  duration?: number;
  /** How loud a voice message is over time, from 0 to WAVEFORM_MAX. */
  waveform?: number[];
  /** Base64. A small JPEG or WebP, which the sender's app made. */
  preview?: string;
}

export const WAVEFORM_MAX = 31;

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

export const LIMITS = {
  name: 48,
  about: 160,
  changesPerMessage: 100,
  /** The server accepts a little more, because encryption adds something. */
  fileBytes: 25 * 1024 * 1024,
  fileName: 120,
  /** In base64. Leaves half of a message for the text. */
  previewLength: 15_000,
  waveform: 64,
  /** In seconds. */
  expiresIn: { min: 5, max: 365 * 24 * 60 * 60 },
} as const;

export const HEX_ID = /^[0-9a-f]{32}$/;
const HASH = /^[0-9a-f]{64}$/;
const BASE64_32 = /^[A-Za-z0-9+/]{43}=$/;
/** The first bytes of a JPEG or a WebP. */
const PREVIEW = /^(\/9j\/|UklGR)[A-Za-z0-9+/]*={0,2}$/;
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
    case 'text':
    case 'file': {
      if (typeof text !== 'string') return undefined;
      const { replyTo, isForwarded, expiresIn } = value;
      if (context && !matches(HEX_ID, id)) return undefined;
      // Never kept for longer than the sender wanted, so nonsense is not simply ignored.
      if (expiresIn !== undefined && !isLifetime(expiresIn)) return undefined;
      const file = type === 'file' ? decodeFile(value['file']) : undefined;
      if (type === 'file' && !file) return undefined;
      return {
        ...(file ? { type: 'file', file } : { type: 'text' }),
        text,
        ...(expiresIn === undefined ? {} : { expiresIn }),
        ...(matches(MESSAGE, replyTo) ? { replyTo } : {}),
        ...(isForwarded === true ? { isForwarded } : {}),
        ...(context && matches(HEX_ID, id) ? { id } : {}),
        ...inGroup,
      };
    }
    case 'timer': {
      const { expiresIn, at } = value;
      if (expiresIn !== null && !isLifetime(expiresIn)) return undefined;
      return isCount(at) ? { type, expiresIn, at, ...inGroup } : undefined;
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

/** Leaves out what is not valid, unless the file cannot be opened without it. */
export function decodeFile(value: unknown): FileReference | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { token, secret, hash, size, name, kind, ...rest } = value as Record<string, unknown>;
  const { width, height, duration, waveform, preview } = rest;
  if (!matches(BASE64_32, token) || !matches(BASE64_32, secret) || !matches(BASE64_32, hash)) {
    return undefined;
  }
  if (!isCount(size) || size > LIMITS.fileBytes || typeof name !== 'string') return undefined;
  if (!FILE_KINDS.includes(kind as FileKind)) return undefined;
  const hasSize = isCount(width) && isCount(height) && width * height > 0;
  const levels = Array.isArray(waveform) ? waveform.slice(0, LIMITS.waveform) : [];
  const isWaveform = levels.every((level) => isCount(level) && level <= WAVEFORM_MAX);
  return {
    token,
    secret,
    hash,
    size,
    name: cleanLine(name, LIMITS.fileName),
    kind: kind as FileKind,
    ...(hasSize ? { width, height } : {}),
    ...(isCount(duration) ? { duration } : {}),
    ...(levels.length > 0 && isWaveform ? { waveform: levels as number[] } : {}),
    ...(matches(PREVIEW, preview) && preview.length <= LIMITS.previewLength ? { preview } : {}),
  };
}

export const isLifetime = (value: unknown): value is number =>
  isCount(value) && value >= LIMITS.expiresIn.min && value <= LIMITS.expiresIn.max;

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

/** Undefined without a group, and null if it is not valid. */
function decodeContext(value: unknown): GroupContext | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) return null;
  const { group, head } = value as Record<string, unknown>;
  return matches(HEX_ID, group) && matches(HASH, head) ? { group, head } : null;
}

const matches = (pattern: RegExp, value: unknown): value is string =>
  typeof value === 'string' && pattern.test(value);
