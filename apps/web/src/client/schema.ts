/** What is stored in the browser, and how older versions of it are brought up to date. */
import type {
  Bytes,
  Handshake,
  OwnIdentity,
  PublicIdentity,
  RatchetState,
  SignedDeviceList,
  SignedIdentity,
  SignedPrekey,
  WrappedVaultKey,
} from '@e2ee-chat/crypto';
import type {
  DBSchema,
  IDBPDatabase,
  IDBPIndex,
  IDBPObjectStore,
  IDBPTransaction,
  IndexNames,
  StoreNames,
  StoreValue,
} from 'idb';
import type { CallMedia, CallResult } from './call-content.ts';
import type { Content, FileKind, FileReference, GroupContext, MessageChange } from './content.ts';
import type { Change, MemberKeys } from './groups.ts';
import type { PendingLink } from './linking.ts';

export interface Account extends OwnIdentity {
  signingPrivateKey: CryptoKey;
  signedPrekey: OwnPrekey;
  /** Messages for these may still be on their way. */
  previousPrekeys: (OwnPrekey & { retiredAt: number })[];
  nextPrekeyId: number;
  /** False until the server has confirmed the registration, or linking is complete. */
  isRegistered: boolean;
  /** Only on a linked device: the identity of the account, which is that of its first device. */
  linkedTo?: SignedIdentity;
  /** Only while this browser is being linked. */
  pendingLink?: PendingLink;
  /** The newest list of devices that we signed or checked. Missing if the server allows only one. */
  deviceList?: SignedDeviceList;
  /** The highest signed prekey ID of each other device of this account. */
  prekeyIds?: Record<string, number>;
  /**
   * Until the server has taken it: the old recovery key says that these new keys take over the
   * account.
   */
  recoveryProof?: Bytes;
  /** Linked devices that still have to get the chats from here. */
  historyFor?: string[];
  /** Files with chats from the first device, which were not added here yet. */
  historyFrom?: HistoryFile[];
}

/** One part of the chats that a new device gets. Lies encrypted on the server for a short time. */
export type HistoryFile = Pick<FileReference, 'token' | 'secret' | 'hash' | 'size'>;

export type OwnPrekey = SignedPrekey & { privateKey: CryptoKey };

export interface OneTimePrekey {
  keyId: number;
  publicKey: Bytes;
  privateKey: CryptoKey;
}

export type NewPrekey = Omit<OneTimePrekey, 'keyId'>;

/** The identity we first saw for a user. It must never change without the user knowing. */
export interface Contact {
  username: string;
  identity: PublicIdentity;
  /** The user has compared the safety number for this identity. */
  isVerified?: boolean;
  /** When they did. Missing if that was before the app recorded it. */
  verifiedAt?: number;
  /** Different keys that we have seen since. Nothing is sent until the user accepts them. */
  newIdentity?: PublicIdentity;
  /** With new keys: the old ones had been compared. */
  wasVerified?: boolean;
  /** The new keys are signed with the recovery key that the old ones had announced. */
  isRecovered?: boolean;
  /** The highest ID among their signed prekeys with a date. An older one must not come back. */
  prekeyId?: number;
  /** The same for each of their devices. */
  prekeyIds?: Record<string, number>;
  /** The newest list of their devices that we checked. From then on they always have one. */
  deviceList?: SignedDeviceList;
  /** When we first saw one. */
  listSince?: number;
}

export interface Session {
  peer: string;
  /** Their device, or empty in sessions for message format 3, where users have only one. */
  device: string;
  /** Hex, so that sessions sort the same way on both devices. */
  id: string;
  /** Changes with every message. Always saved together with the message that changed it. */
  ratchet: RatchetState;
  /** Included in every message until the peer has shown that they have the session. */
  handshake: Handshake | null;
  /** When it was last used here. Missing in sessions from before that was recorded. */
  usedAt?: number;
  /** Messages that never arrived and whose keys were deleted since. */
  lostCount?: number;
}

/** Why a message failed. The page turns this into an explanation. */
export type Problem =
  | 'identity_changed'
  | 'invalid_keys'
  | 'unknown_user'
  | 'unreadable'
  /** One of the two users has blocked the other. */
  | 'blocked'
  /** Our files on the server take up all the space we may use. */
  | 'file_quota'
  /** The server does not take the file, for example because it is full. */
  | 'file_refused'
  /** Their app is too old to hear from a linked device. The first device can write to them. */
  | 'old_app';

export type MessageStatus =
  /** Ours, and not yet confirmed by the server. It is sent again after reconnecting. */
  | 'sending'
  /** Ours, and waiting on the server. */
  | 'sent'
  /** Ours, and saved on the other user's device. */
  | 'delivered'
  /** Ours, and seen by the other user, if they tell. */
  | 'read'
  /** Ours, and will not be sent. */
  | 'failed'
  | 'received'
  /** Arrived and was genuine, but this version of the app does not know what it is. */
  | 'unsupported'
  /** Arrived, but could not be decrypted. */
  | 'unreadable'
  /** Not a message, but something that happened, such as a new member. */
  | 'event';

const INCOMING: MessageStatus[] = ['received', 'unsupported', 'unreadable'];
export const isIncoming = ({ status }: { status: MessageStatus }) => INCOMING.includes(status);

/** How far a message to a group got, for one member. */
export type Delivery = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export type ChatEvent =
  | { kind: 'contact-request' | 'contact-accepted'; by: string }
  /** The list of someone's devices has changed. */
  | { kind: 'device-added' | 'device-removed'; by: string }
  /** Null if messages stay from now on. */
  | { kind: 'timer'; by: string; expiresIn: number | null }
  /** On this device only. By whoever called. */
  | { kind: 'call'; by: string; media: CallMedia; result: CallResult; seconds?: number }
  | {
      kind: 'created' | 'invited' | 'joined' | 'left' | 'removed' | 'info' | 'admin' | 'not-admin';
      by: string;
      user?: string;
    };

export interface ChatMessage {
  /** The order on this device. */
  seq: number;
  /** The chat it belongs to: a username, or the key of a group. */
  peer: string;
  /**
   * The message ID from the encrypted header, in hex. Null until our message is encrypted. In groups
   * it is the author and the ID they chose, because each member's copy has its own header.
   */
  id: string | null;
  status: MessageStatus;
  text: string;
  sentAt: number;
  problem: Problem | null;
  /** Ours: the server deletes it then, if nobody has fetched it. */
  serverUntil?: number;
  /** The author, in groups. */
  from?: string;
  replyTo?: string;
  isForwarded?: true;
  file?: FileReference;
  /** Seconds it stays here after it was sent or read. */
  expiresIn?: number;
  /** Set once that time runs. */
  disappearsAt?: number;
  /** How often it was edited. */
  version?: number;
  /** The author deleted it for everyone. The text is gone. */
  isDeleted?: true;
  isPinned?: boolean;
  /** When each user last pinned it or took it away. An older one that arrives later does not count. */
  pinTimes?: Record<string, number>;
  /** One for each user. */
  reactions?: Record<string, { emoji: string | null; at: number }>;
  /** Our messages to a group, for each member. */
  deliveries?: Record<string, Delivery>;
  event?: ChatEvent;
  /** Later messages arrived before this one. */
  isLate?: true;
  /** Goes up with every change, so that the page only draws what changed. */
  revision?: number;
}

/** What a reply shows of the message it answers. It comes from our own copy, so it is genuine. */
export interface Quote {
  seq: number;
  author: string;
  text: string;
  isDeleted: boolean;
  file?: { kind: FileKind };
}

export interface ShownMessage extends ChatMessage {
  /** Ours, never confirmed, and deleted by the server since. */
  isUndelivered?: true;
  /** Null if we do not have the message. */
  quote?: Quote | null;
}

/** Something to send. It stays here until the server confirms it. */
export interface OutboxEntry {
  seq: number;
  /** Our own name for what our other devices have to know. */
  peer: string;
  content: Content;
  /**
   * The encrypted message in format 3. It is saved so that sending again repeats exactly the same
   * message, with the same ID, and the recipient can recognise it.
   */
  payload: Bytes | null;
  /** The same in format 4, once for each device that has one. Null when the server has it. */
  copies?: { device: string; payload: Bytes | null }[];
  /** Hex. All copies have it. Missing where nobody has to recognise the message. */
  messageId?: string;
  /** Only for this device. */
  device?: string;
  /** The chat message this belongs to. Null for receipts. */
  messageSeq: number | null;
  /** In groups, the keys that the group knows for this member. Nothing is sent to other keys. */
  expects?: MemberKeys;
}

export interface Conversation {
  peer: string;
  unread: number;
  /** Position of the newest message. */
  lastSeq: number;
  isArchived?: boolean;
  /** No notifications until then. */
  mutedUntil?: number;
  /** Position of the first message that was not read. */
  firstUnread?: number;
}

export interface ConversationSummary extends Conversation {
  lastMessage: ShownMessage;
  person?: Person;
  group?: GroupInfo;
}

/** Whether we want to hear from someone, and they from us. */
export type Relation =
  /** We wrote first, and they have not answered yet. */
  | 'requested'
  /** They wrote first, and we have not answered yet. */
  | 'incoming'
  | 'accepted'
  /** We turned them down. What they send is thrown away until we write to them. */
  | 'declined'
  /** Known only because we blocked them. */
  | 'none';

export interface Person {
  username: string;
  relation: Relation;
  isBlocked: boolean;
  /** Messages were refused at some time, which leaves gaps in the count of missing ones. */
  wasBlocked: boolean;
  /** The server does not know yet that we blocked or unblocked them. */
  isBlockPending?: boolean;
  /** Chosen by them. Anyone can call themselves anything, so never show it without the username. */
  name: string;
  about: string;
  /** When they said so. An older one that arrives later does not count. */
  profileAt?: number;
  /** The same for what the user decided about them, on any device. */
  decidedAt?: number;
  /** The newest kind of group that their app understands, as far as they told us. */
  groups?: number;
  /** The same about our app, as far as we told them. 0 if their keys have changed since. */
  toldGroups?: number;
}

export interface GroupMember {
  username: string;
  hasJoined: boolean;
  isAdmin: boolean;
  /** Whether we may remove them, or take away their role. */
  canManage: boolean;
}

export interface GroupInfo {
  /** The key of the chat. */
  chat: string;
  name: string;
  about: string;
  /** Our own place in it. "Out" after leaving or being removed. */
  status: 'invited' | 'joined' | 'out';
  isAdmin: boolean;
  /** Comes from a backup, and can only be read. */
  isRestored: boolean;
  /** Who invited us, or created the group. */
  invitedBy: string;
  maxMembers: number;
  members: GroupMember[];
}

export interface StoredGroup {
  id: string;
  /** Every change we know, also from branches that do not count. Their signatures were checked. */
  changes: Change[];
  /** Our own changes from other branches that we have made again, or that are no longer needed. */
  settled: string[];
  /** When the last change arrived. */
  changedAt: number;
  /** It comes from a backup by this user, and can only be read. */
  restoredFrom?: string;
}

export interface Settings {
  name: string;
  about: string;
  sendsRead: boolean;
  sendsTyping: boolean;
  notifiesMessages: boolean;
  notifiesRequests: boolean;
  notifiesGroups: boolean;
  /** Also through the operating system while the page is in the background. */
  usesSystem: boolean;
  /**
   * Since when this browser has its address for pushes, which tell about news while the app is
   * closed. 0 means that the user does not want them.
   */
  pushSince: number;
  /** Only for pushes. The open app always tells about these. */
  pushesCalls: boolean;
  pushesSecurity: boolean;
  /** Show the text of messages in notifications. */
  showsText: boolean;
  /** Show in notifications who wrote. */
  showsName: boolean;
  /** Show the newest message of each chat in the list. */
  showsPreviews: boolean;
  /** Tell contacts that the app is open, and see the same of them. */
  showsOnline: boolean;
  /** Lock after so many minutes without use, if there is a passphrase. 0 means never. */
  lockAfter: number;
}

export const DEFAULT_SETTINGS: Settings = {
  name: '',
  about: '',
  sendsRead: true,
  sendsTyping: true,
  notifiesMessages: true,
  notifiesRequests: true,
  notifiesGroups: true,
  usesSystem: false,
  pushSince: 0,
  pushesCalls: true,
  pushesSecurity: true,
  showsText: false,
  showsName: true,
  showsPreviews: true,
  showsOnline: false,
  lockAfter: 15,
};

export type SecurityEventKind =
  | 'keys-changed'
  | 'keys-accepted'
  | 'verified'
  | 'unverified'
  /** The user compared the numbers, and they were different. */
  | 'verification-failed'
  /** The server offered a prekey that is too old, or older than one we have seen. */
  | 'old-prekey'
  | 'no-one-time-prekey'
  | 'messages-missing'
  /** A first message for a session that has already ended. */
  | 'replay-refused'
  | 'other-login'
  /** The server gives others keys for us that are not ours. */
  | 'own-keys-replaced'
  | 'wrong-passphrase'
  | 'vault-on'
  | 'vault-off'
  | 'passphrase-changed'
  | 'backup-made'
  | 'backup-restored'
  /** A new encrypted session with a contact, started by either side. */
  | 'session-started'
  /** A message that could not be decrypted, for any other reason than changed keys. */
  | 'decryption-failed'
  /** We replaced our signed prekey, as every week. */
  | 'prekey-renewed'
  /** The user ended other logins, and the server confirmed it. */
  | 'login-ended'
  /** The server says that this account does not exist. */
  | 'login-refused'
  /** The user linked a device from here, and it answered. */
  | 'device-linked'
  /** The numbers were different, so a device was not linked. */
  | 'link-refused'
  /** The first device added one, and this one heard of it. */
  | 'device-added'
  | 'device-removed'
  /** The server has a list of our devices that is old, changed or not signed by us. */
  | 'device-list-wrong'
  /** The same for a contact. */
  | 'contact-device-added'
  | 'contact-device-removed'
  | 'contact-list-wrong'
  /** Whoever answered a call did not have the keys of the contact. */
  | 'call-refused'
  /** Our chats went to a device that the user linked, or came from the first one. */
  | 'history-sent'
  | 'history-received'
  | 'history-failed'
  | 'recovery-made'
  /** This account was moved here with its recovery key. */
  | 'account-recovered';

/** Something that concerns security. Kept on this device only. */
export interface SecurityEvent {
  seq: number;
  at: number;
  kind: SecurityEventKind;
  /** The contact it is about. */
  user?: string;
  count?: number;
  isSeen: boolean;
}

/** "alert": likely an attack if the user cannot explain it. "warning": often harmless. */
export type Severity = 'alert' | 'warning' | 'info';
export type EventTopic = 'keys' | 'messages' | 'logins' | 'browser';
/** Where our knowledge comes from. The server may lie. */
export type EventSource = 'user' | 'checked' | 'server';

export const EVENT_FACTS: Record<
  SecurityEventKind,
  { severity: Severity; topic: EventTopic; source: EventSource }
> = {
  'keys-changed': { severity: 'alert', topic: 'keys', source: 'checked' },
  'keys-accepted': { severity: 'info', topic: 'keys', source: 'user' },
  verified: { severity: 'info', topic: 'keys', source: 'user' },
  unverified: { severity: 'info', topic: 'keys', source: 'user' },
  'verification-failed': { severity: 'alert', topic: 'keys', source: 'checked' },
  'old-prekey': { severity: 'warning', topic: 'keys', source: 'checked' },
  'no-one-time-prekey': { severity: 'info', topic: 'keys', source: 'server' },
  'messages-missing': { severity: 'warning', topic: 'messages', source: 'checked' },
  'replay-refused': { severity: 'warning', topic: 'messages', source: 'checked' },
  'other-login': { severity: 'alert', topic: 'logins', source: 'server' },
  'own-keys-replaced': { severity: 'alert', topic: 'keys', source: 'checked' },
  'wrong-passphrase': { severity: 'warning', topic: 'browser', source: 'checked' },
  'vault-on': { severity: 'info', topic: 'browser', source: 'user' },
  'vault-off': { severity: 'info', topic: 'browser', source: 'user' },
  'passphrase-changed': { severity: 'info', topic: 'browser', source: 'user' },
  'backup-made': { severity: 'info', topic: 'browser', source: 'user' },
  'backup-restored': { severity: 'info', topic: 'browser', source: 'user' },
  'session-started': { severity: 'info', topic: 'keys', source: 'checked' },
  'decryption-failed': { severity: 'warning', topic: 'messages', source: 'checked' },
  'prekey-renewed': { severity: 'info', topic: 'keys', source: 'checked' },
  'login-ended': { severity: 'info', topic: 'logins', source: 'user' },
  'login-refused': { severity: 'warning', topic: 'logins', source: 'server' },
  'device-linked': { severity: 'info', topic: 'logins', source: 'user' },
  'link-refused': { severity: 'warning', topic: 'logins', source: 'user' },
  'device-added': { severity: 'alert', topic: 'logins', source: 'checked' },
  'device-removed': { severity: 'info', topic: 'logins', source: 'checked' },
  'device-list-wrong': { severity: 'alert', topic: 'logins', source: 'checked' },
  'contact-device-added': { severity: 'info', topic: 'keys', source: 'checked' },
  'contact-device-removed': { severity: 'info', topic: 'keys', source: 'checked' },
  'contact-list-wrong': { severity: 'alert', topic: 'keys', source: 'checked' },
  'call-refused': { severity: 'alert', topic: 'keys', source: 'checked' },
  'history-sent': { severity: 'info', topic: 'logins', source: 'user' },
  'history-received': { severity: 'info', topic: 'logins', source: 'checked' },
  'history-failed': { severity: 'warning', topic: 'logins', source: 'checked' },
  'recovery-made': { severity: 'info', topic: 'keys', source: 'user' },
  'account-recovered': { severity: 'info', topic: 'keys', source: 'user' },
};

/** The user is told about these at once. */
export const isImportant = ({ kind }: Pick<SecurityEvent, 'kind'>): boolean =>
  EVENT_FACTS[kind].severity !== 'info';

export interface StoredVault {
  wrapped: WrappedVaultKey;
  /** Turning encryption on or off takes a while, and continues here if it was interrupted. */
  state: 'sealing' | 'ready' | 'opening';
  /** Wrong passphrases since it was last opened. */
  failedAttempts: number;
}

/** Something the user may want to know at once. */
export interface Notice {
  kind: 'message' | 'request' | 'accepted' | 'group' | 'security';
  chat: string;
  /** Who did it. */
  from: string;
  /** The name of the group, if it is about one. */
  groupName?: string;
  /** Empty for messages that disappear, because the system could keep a notification. */
  text: string;
  file?: { kind: FileKind };
  /** With the kind "security". */
  event?: SecurityEvent;
}

const GROUP_PREFIX = 'group:';
/** Has a colon, which no username can have. */
export const groupChat = (id: string) => `${GROUP_PREFIX}${id}`;
/** The ID of the group, or undefined for a chat with one user. */
export const groupIdOf = (chat: string): string | undefined =>
  chat.startsWith(GROUP_PREFIX) ? chat.slice(GROUP_PREFIX.length) : undefined;

/** A decrypted message, ready to be saved. */
export interface ReceivedMessage {
  peer: string;
  /** Which device sent it. Missing in format 3. */
  device?: string;
  id: string;
  sentAt: number;
  content: Content;
  /** Opened changes, if the content is a group log. */
  changes?: Change[];
  isLate?: true;
}

export interface EarlyChange {
  seq: number;
  chat: string;
  id: string;
  from: string;
  sentAt: number;
  /** The last two are about our own messages and those that we read on another device. */
  change: MessageChange | ReadingMark;
}

export interface ReadingMark {
  type: 'read' | 'seen';
  id: string;
}

export const isReadingMark = (change: EarlyChange['change']): change is ReadingMark =>
  change.type === 'read' || change.type === 'seen';

/** A message in a format that a newer version may be able to read. */
export interface LaterMessage {
  seq: number;
  peer: string;
  /** Of the row in the chat that stands for it. */
  id: string;
  /** Base64, exactly as it arrived. */
  payload: string;
}

export interface HeldMessage {
  seq: number;
  group: string;
  from: string;
  device?: string;
  sentAt: number;
  content: Extract<Content, { in?: GroupContext }>;
}

/** How long messages in one chat stay. */
export interface Timer {
  chat: string;
  expiresIn: number | null;
  /** When it was set. The newest one counts. */
  at: number;
  by: string;
}

/** Text that was not sent yet. It never leaves this device, and is in no backup. */
export interface Draft {
  chat: string;
  text: string;
}

export interface Schema extends DBSchema {
  account: { key: string; value: Account };
  oneTimePrekeys: { key: number; value: OneTimePrekey };
  contacts: { key: string; value: Contact };
  sessions: {
    key: [string, string, string];
    value: Session;
    indexes: { byPeer: string; byDevice: [string, string] };
  };
  messages: {
    key: number;
    value: ChatMessage;
    indexes: { byPeer: [string, number]; byId: [string, string] };
  };
  conversations: { key: string; value: Conversation };
  outbox: { key: number; value: OutboxEntry };
  /** Received messages that we have not yet told the sender about. */
  receipts: {
    key: [string, string];
    value: { peer: string; id: string; device?: string; in?: GroupContext };
  };
  /**
   * Receipts that others sent us, and messages the user deleted. Other messages are recognised by
   * their ID in `messages`.
   */
  handledReceipts: { key: [string, string]; value: { peer: string; id: string } };
  /** The one KeyStore that may write. */
  owner: { key: string; value: string };
  people: { key: string; value: Person };
  groups: { key: string; value: StoredGroup };
  settings: { key: string; value: Settings };
  /** Changes to messages that have not arrived yet. */
  early: { key: number; value: EarlyChange; indexes: { byMessage: [string, string] } };
  /** Messages in a group from after a change that has not arrived yet. */
  held: { key: number; value: HeldMessage; indexes: { byGroup: string } };
  /** The key for all other data, wrapped with the passphrase. Empty without one. */
  vault: { key: string; value: StoredVault };
  events: { key: number; value: SecurityEvent };
  /** Sessions we deleted. Their first message must not start them again. */
  endedSessions: {
    key: [string, string];
    value: { peer: string; id: string; endedAt: number };
  };
  /** Our own logins, and others that the user was already told about. */
  logins: { key: string; value: { id: string } };
  /**
   * Files of messages, exactly as they are on the server. The key is only in the message, so they
   * do not have to be encrypted a second time.
   */
  files: { key: number; value: { seq: number; data: Bytes } };
  /** Messages whose file is not on the server yet. */
  uploads: { key: number; value: { seq: number } };
  /** Our files that still have to be deleted from the server, by their token. */
  removals: { key: string; value: { token: string } };
  timers: { key: string; value: Timer };
  /** When messages have to be deleted. Only numbers, so that it can be read quickly. */
  disappearing: { key: number; value: { seq: number; at: number }; indexes: { byTime: number } };
  later: { key: number; value: LaterMessage };
  drafts: { key: string; value: Draft };
}

export const STORES = [
  'account',
  'oneTimePrekeys',
  'contacts',
  'sessions',
  'messages',
  'conversations',
  'outbox',
  'receipts',
  'handledReceipts',
  'owner',
  'people',
  'groups',
  'settings',
  'early',
  'held',
  'vault',
  'events',
  'endedSessions',
  'logins',
  'files',
  'uploads',
  'removals',
  'timers',
  'disappearing',
  'later',
  'drafts',
] as const;
export type StoreName = (typeof STORES)[number];

type UpgradeTransaction = IDBPTransaction<Schema, StoreNames<Schema>[], 'versionchange'>;

/**
 * Steps that bring a user's data up to date, in order. The number of steps is the version of the
 * database. Never change a step that was released; add another.
 */
export const UPGRADES: ((db: IDBPDatabase<Schema>, tx: UpgradeTransaction) => unknown)[] = [
  createFirstStores,
  (db, tx) => {
    db.createObjectStore('handledReceipts', { keyPath: ['peer', 'id'] });
    db.createObjectStore('owner');
    return endOldSessions(tx);
  },
  addPeopleAndGroups,
  addSecurityStores,
  (db) => {
    db.createObjectStore('files', { keyPath: 'seq' });
    db.createObjectStore('uploads', { keyPath: 'seq' });
    db.createObjectStore('removals', { keyPath: 'token' });
    db.createObjectStore('timers', { keyPath: 'chat' });
    db.createObjectStore('disappearing', { keyPath: 'seq' }).createIndex('byTime', 'at');
  },
  addDevices,
  (db) => {
    db.createObjectStore('drafts', { keyPath: 'chat' });
  },
  // Nothing to change. It only keeps apps from before large groups away from this data: they would
  // read such a group by the rules of small ones, and could go on writing to someone who was removed.
  () => undefined,
];

type Methods = 'get' | 'getAll' | 'getKey' | 'getAllKeys' | 'count' | 'openKeyCursor';

type Index<N extends StoreName, I extends IndexNames<Schema, N>> = Omit<
  Pick<IDBPIndex<Schema, StoreName[], N, I, 'readwrite'>, Methods>,
  'getAll'
> & {
  getAll(
    query?: Schema[N] extends { indexes: Record<I, infer K> } ? K | IDBKeyRange : IDBKeyRange,
    count?: number,
    /** Saves decrypting records that are not needed. Without encryption it has no effect. */
    isWanted?: (clear: Partial<StoreValue<Schema, N>>) => boolean,
  ): Promise<StoreValue<Schema, N>[]>;
};

export type Store<N extends StoreName> = Pick<
  IDBPObjectStore<Schema, StoreName[], N, 'readwrite'>,
  Methods | 'delete' | 'clear'
> &
  Required<Pick<IDBPObjectStore<Schema, StoreName[], N, 'readwrite'>, 'put' | 'add'>> & {
    index<I extends IndexNames<Schema, N>>(name: I): Index<N, I>;
  };

/** What sealed.ts offers: a transaction that encrypts, if the user chose a passphrase. */
export interface WriteTransaction {
  objectStore<N extends StoreName>(name: N): Store<N>;
  readonly done: Promise<void>;
}

/**
 * Sessions from before the Double Ratchet cannot continue. The next message starts a new one, and
 * waiting messages that were already encrypted are encrypted again.
 */
async function endOldSessions(tx: UpgradeTransaction): Promise<void> {
  await tx.objectStore('sessions').clear();
  const outbox = tx.objectStore('outbox');
  for (const entry of await outbox.getAll()) await outbox.put({ ...entry, payload: null });
}

function createFirstStores(db: IDBPDatabase<Schema>): void {
  db.createObjectStore('account');
  db.createObjectStore('oneTimePrekeys', { keyPath: 'keyId' });
  db.createObjectStore('contacts', { keyPath: 'username' });
  const sessions = db.createObjectStore('sessions', { keyPath: ['peer', 'id'] });
  sessions.createIndex('byPeer', 'peer');
  const messages = db.createObjectStore('messages', { keyPath: 'seq', autoIncrement: true });
  messages.createIndex('byPeer', ['peer', 'seq']);
  messages.createIndex('byId', ['peer', 'id'], { unique: true });
  db.createObjectStore('conversations', { keyPath: 'peer' });
  db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
  db.createObjectStore('receipts', { keyPath: ['peer', 'id'] });
}

/** Whoever has a chat with us already is a contact. */
async function addPeopleAndGroups(db: IDBPDatabase<Schema>, tx: UpgradeTransaction): Promise<void> {
  const people = db.createObjectStore('people', { keyPath: 'username' });
  db.createObjectStore('groups', { keyPath: 'id' });
  db.createObjectStore('settings');
  const early = db.createObjectStore('early', { keyPath: 'seq', autoIncrement: true });
  early.createIndex('byMessage', ['chat', 'id']);
  const held = db.createObjectStore('held', { keyPath: 'seq', autoIncrement: true });
  held.createIndex('byGroup', 'group');
  for (const username of await tx.objectStore('conversations').getAllKeys()) {
    await people.put(newPerson(username, 'accepted'));
  }
}

async function addSecurityStores(db: IDBPDatabase<Schema>, tx: UpgradeTransaction): Promise<void> {
  db.createObjectStore('vault');
  db.createObjectStore('events', { keyPath: 'seq', autoIncrement: true });
  db.createObjectStore('endedSessions', { keyPath: ['peer', 'id'] });
  db.createObjectStore('logins', { keyPath: 'id' });
  const accounts = tx.objectStore('account');
  for (const key of await accounts.getAllKeys()) {
    const account = await accounts.get(key);
    if (!account) continue;
    // Without a date it is replaced at the next login.
    const signedPrekey = { ...account.signedPrekey, createdAt: null };
    await accounts.put({ ...account, signedPrekey, previousPrekeys: [] }, key);
  }
}

/** Until now every user had one device, so all sessions go on as sessions of format 3. */
async function addDevices(db: IDBPDatabase<Schema>, tx: UpgradeTransaction): Promise<void> {
  db.createObjectStore('later', { keyPath: 'seq', autoIncrement: true });
  const old = await tx.objectStore('sessions').getAll();
  db.deleteObjectStore('sessions');
  const sessions = db.createObjectStore('sessions', { keyPath: ['peer', 'device', 'id'] });
  sessions.createIndex('byPeer', 'peer');
  sessions.createIndex('byDevice', ['peer', 'device']);
  for (const session of old) await sessions.put({ ...session, device: '' });
}

export const newPerson = (username: string, relation: Relation): Person => ({
  username,
  relation,
  isBlocked: false,
  wasBlocked: false,
  name: '',
  about: '',
});
