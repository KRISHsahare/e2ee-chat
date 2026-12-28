import { type CallContent, decodeCall } from './call-content.ts';
import { isUsername } from './username.ts';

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
  /** "groups" is the newest kind of group that their app understands. Missing in old apps. */
  | { type: 'profile'; name: string; about: string; groups?: number }
  /** Changes to a group, oldest first. */
  | { type: 'group-log'; group: string; changes: SignedChange[] }
  /** Asks for all changes to a group, because some are missing. */
  | { type: 'group-sync'; group: string }
  /** About a call between two people. */
  | CallContent
  /** For our own other devices, and only believed if it comes from one of them. */
  | { type: 'own'; own: OwnContent }
  /** Something this version does not know, probably from a newer one. Never sent. */
  | { type: 'unsupported' };

/** What one device of a user tells the others. */
export type OwnContent =
  /** This went to a chat, or was changed here in the same way. */
  | {
      do: 'sent';
      chat: string;
      id: string;
      sentAt: number;
      content: Exclude<Content, { type: 'own' }>;
    }
  /** These messages were read. */
  | { do: 'seen'; chat: string; ids: string[] }
  /** What someone is to us. */
  | { do: 'person'; person: SyncedPerson }
  /** The keys that we saw first for someone. */
  | { do: 'keys'; username: string; keys: { identityKey: string; signingKey: string } }
  /**
   * A message in format 3, which contacts with an old app can only send to the first device. It
   * passes them on.
   */
  | {
      do: 'passed';
      from: string;
      id: string;
      sentAt: number;
      content: Exclude<Content, { type: 'own' }>;
    }
  | { do: 'timer'; chat: string; by: string; expiresIn: number | null; at: number }
  /** Chats from before a device was linked, in files that it can fetch. */
  | { do: 'history'; files: HistoryReference[] };

export interface SyncedPerson {
  username: string;
  relation: 'requested' | 'incoming' | 'accepted' | 'declined' | 'none';
  isBlocked: boolean;
  name: string;
  about: string;
}

type HistoryReference = Pick<FileReference, 'token' | 'secret' | 'hash' | 'size'>;

/** Which list of devices the sender has. Goes with everything in format 4. */
export interface ListReference {
  number: number;
  /** Base64. */
  hash: string;
}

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
/** 65 bytes in base64. */
const PUBLIC_KEY = /^[A-Za-z0-9+/]{87}=$/;
const BASE64_32 = /^[A-Za-z0-9+/]{43}=$/;
/** The first bytes of a JPEG or a WebP. */
const PREVIEW = /^(\/9j\/|UklGR)[A-Za-z0-9+/]*={0,2}$/;
/** In a chat the ID of a message, and in a group its author and the ID they chose. */
const MESSAGE = /^([a-z0-9_]{3,32}:)?[0-9a-f]{32}$/;
/** One emoji, however many characters it is made of. */
export const EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v');

/**
 * The sizes that a message can have before it is encrypted. The server sees only which one it is.
 * The last one still fits into the 32 KiB that the server accepts, with the largest header.
 * docs/MESSAGE_PADDING_DESIGN.md compares them with others.
 */
const PADDED_SIZES = [512, 1024, 2048, 4096, 8192, 16_384, 32_256];

/** In bytes, without padding. */
export function contentSize(content: Content, list?: ListReference): number {
  return new TextEncoder().encode(toJson(content, list)).length;
}

/** The JSON and spaces after it, which every version skips when it reads the JSON. */
export function encodeContent(content: Content, list?: ListReference): string {
  const size = contentSize(content, list);
  const padded = PADDED_SIZES.find((one) => one >= size);
  if (padded === undefined) throw new RangeError('The content does not fit into a message');
  return toJson(content, list) + ' '.repeat(padded - size);
}

const toJson = (content: Content, list?: ListReference): string =>
  JSON.stringify(list ? { ...content, list } : content);

/** Undefined if there is none, or it makes no sense. */
export function decodeList(json: string): ListReference | undefined {
  try {
    const { list } = JSON.parse(json) as { list?: Record<string, unknown> };
    const { number, hash } = list ?? {};
    return isCount(number) && matches(BASE64_32, hash) ? { number, hash } : undefined;
  } catch {
    return undefined;
  }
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
      const { name, about, groups } = value;
      if (typeof name !== 'string' || typeof about !== 'string') return undefined;
      return {
        type,
        name: cleanLine(name, LIMITS.name),
        about: cleanLine(about, LIMITS.about),
        ...(Number.isSafeInteger(groups) ? { groups: groups as number } : {}),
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
    case 'call':
      return decodeCall(value);
    case 'own': {
      const own = decodeOwn((value['own'] ?? {}) as Record<string, unknown>);
      return own && { type, own };
    }
    default:
      return undefined;
  }
}

/** Another device of ours is honest, but it may have another version of this app. */
function decodeOwn(value: Record<string, unknown>): OwnContent | undefined {
  const { chat, id, ids, from, sentAt, by, expiresIn, at, files } = value;
  const inner = () => {
    const content = decode((value['content'] ?? {}) as Record<string, unknown>);
    return content?.type === 'own' ? undefined : (content ?? ({ type: 'unsupported' } as const));
  };
  switch (value['do']) {
    case 'sent': {
      const content = inner();
      if (!isChat(chat) || !matches(HEX_ID, id) || !isCount(sentAt) || !content) return undefined;
      return { do: 'sent', chat, id, sentAt, content };
    }
    case 'passed': {
      const content = inner();
      if (!isName(from) || !matches(HEX_ID, id) || !isCount(sentAt) || !content) return undefined;
      return { do: 'passed', from, id, sentAt, content };
    }
    case 'seen':
      if (!isChat(chat) || !Array.isArray(ids)) return undefined;
      return { do: 'seen', chat, ids: ids.filter((item) => typeof item === 'string') };
    case 'person': {
      const person = decodePerson((value['person'] ?? {}) as Record<string, unknown>);
      return person && { do: 'person', person };
    }
    case 'keys': {
      const { username } = value;
      const { identityKey, signingKey } = (value['keys'] ?? {}) as Record<string, unknown>;
      if (!isName(username) || !matches(PUBLIC_KEY, identityKey)) return undefined;
      if (!matches(PUBLIC_KEY, signingKey)) return undefined;
      return { do: 'keys', username, keys: { identityKey, signingKey } };
    }
    case 'timer':
      if (!isChat(chat) || !isName(by) || !isCount(at)) return undefined;
      if (expiresIn !== null && !isLifetime(expiresIn)) return undefined;
      return { do: 'timer', chat, by, expiresIn, at };
    case 'history': {
      if (!Array.isArray(files)) return undefined;
      const known = files.flatMap((file: unknown) => {
        const { token, secret, hash, size } = (file ?? {}) as Record<string, unknown>;
        const isRight =
          matches(BASE64_32, token) && matches(BASE64_32, secret) && matches(BASE64_32, hash);
        return isRight && isCount(size) && size <= LIMITS.fileBytes
          ? [{ token, secret, hash, size }]
          : [];
      });
      return known.length === files.length ? { do: 'history', files: known } : undefined;
    }
    default:
      return undefined;
  }
}

const RELATIONS = ['requested', 'incoming', 'accepted', 'declined', 'none'] as const;

function decodePerson(value: Record<string, unknown>): SyncedPerson | undefined {
  const { username, relation, isBlocked, name, about } = value;
  const known = RELATIONS.find((one) => one === relation);
  if (!isName(username) || !known || typeof name !== 'string' || typeof about !== 'string') {
    return undefined;
  }
  return {
    username,
    relation: known,
    isBlocked: isBlocked === true,
    name: cleanLine(name, LIMITS.name),
    about: cleanLine(about, LIMITS.about),
  };
}

const isName = (value: unknown): value is string => typeof value === 'string' && isUsername(value);
/** A username, or the key of a group. */
const isChat = (value: unknown): value is string =>
  isName(value) || matches(/^group:[0-9a-f]{32}$/, value);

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
