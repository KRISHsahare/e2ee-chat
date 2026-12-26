/**
 * What goes into a backup, and how it comes back. A backup has no private keys and no sessions. An
 * old session could use a message key twice, and copied private keys would let two devices, or a
 * thief, act as the same user. The encryption is in packages/crypto/src/backup.ts.
 */
import type { PublicIdentity } from '@e2ee-chat/crypto';
import { EMOJI, HEX_ID, LIMITS, cleanLine, decodeFile, isLifetime } from './content.ts';
import { equalBytes } from './encoding.ts';
import { InvalidBackupError } from './errors.ts';
import { MAX_CHANGES, openChanges, viewGroup } from './groups.ts';
import {
  type ChatEvent,
  type ChatMessage,
  type Contact,
  type Conversation,
  type Delivery,
  type MessageStatus,
  type Person,
  type Problem,
  type StoreName,
  type StoredGroup,
  type WriteTransaction,
  groupIdOf,
  newPerson,
} from './schema.ts';
import { fromJson, toJson } from './sealed.ts';
import { isUsername } from './username.ts';

export const BACKUP_STORES = [
  'conversations',
  'messages',
  'people',
  'contacts',
  'groups',
] as const satisfies StoreName[];

export interface Backup {
  version: 1;
  /** Who made it. */
  username: string;
  identity: PublicIdentity;
  madeAt: number;
  conversations: Conversation[];
  messages: ChatMessage[];
  people: Person[];
  contacts: Contact[];
  groups: StoredGroup[];
}

const MAX_TEXT = 64 * 1024;
/** Written at a time, so that the browser does not have to hold all requests at once. */
const BATCH = 200;
const KEY_BYTES = 65;

export async function collectBackup(tx: WriteTransaction, username: string): Promise<string> {
  const account = await tx.objectStore('account').get('account');
  if (!account) throw new Error('There is no account on this device');
  const { identityKey, signingKey } = account.identity;
  const [conversations, messages, people, contacts, groups] = await Promise.all([
    tx.objectStore('conversations').getAll(),
    tx.objectStore('messages').getAll(),
    tx.objectStore('people').getAll(),
    tx.objectStore('contacts').getAll(),
    tx.objectStore('groups').getAll(),
  ]);
  const backup: Backup = {
    version: 1,
    username,
    identity: { identityKey, signingKey },
    madeAt: Date.now(),
    conversations,
    // A copy that nobody deletes would break the promise of messages that disappear. Who called whom
    // stays on this device.
    messages: messages.filter(
      ({ expiresIn, event }) => expiresIn === undefined && event?.kind !== 'call',
    ),
    people,
    contacts,
    groups,
  };
  return toJson(backup);
}

/**
 * Checks everything, because someone may have been talked into opening a file that is not theirs.
 * Unknown fields are left out. Throws InvalidBackupError.
 */
export async function parseBackup(json: string): Promise<Backup> {
  let value: unknown;
  try {
    value = fromJson(json);
  } catch {
    throw new InvalidBackupError('The backup cannot be read');
  }
  const { version, username, identity, madeAt, ...lists } = fieldsOf(value);
  if (version !== 1) throw new InvalidBackupError('The backup has an unknown version');
  const messages = listOf(lists['messages'], parseMessage);
  const ids = messages.flatMap(({ peer, id }) => (id === null ? [] : [`${peer}/${id}`]));
  need(new Set(ids).size === ids.length);
  return {
    version,
    username: need(isName(username) && username),
    identity: parseIdentity(identity),
    madeAt: count(madeAt),
    conversations: listOf(lists['conversations'], parseConversation),
    messages: messages.sort((a, b) => a.seq - b.seq),
    people: listOf(lists['people'], parsePerson),
    contacts: listOf(lists['contacts'], parseContact),
    groups: await Promise.all(listOf(lists['groups'], (group) => parseGroup(group))),
  };
}

/** Adds what is not here yet, and never changes anything that is. */
export async function restoreBackup(
  tx: WriteTransaction,
  us: string,
  backup: Backup,
): Promise<{ chats: number; messages: number }> {
  const account = await tx.objectStore('account').get('account');
  const isSameUser =
    account !== undefined &&
    equalBytes(account.identity.identityKey, backup.identity.identityKey) &&
    equalBytes(account.identity.signingKey, backup.identity.signingKey);

  const contacts = tx.objectStore('contacts');
  for (const { isVerified, verifiedAt, ...contact } of backup.contacts) {
    if (contact.username === us || (await contacts.getKey(contact.username))) continue;
    // The number that was compared belongs to both users, so another account has another one.
    const mark = isSameUser && isVerified ? { isVerified } : {};
    const date = verifiedAt === undefined ? {} : { verifiedAt };
    await contacts.put({ ...contact, ...mark, ...(isSameUser && isVerified ? date : {}) });
  }
  const people = tx.objectStore('people');
  for (const person of backup.people) {
    if (person.username === us || (await people.getKey(person.username))) continue;
    // Another account has to ask again. What was blocked stays blocked.
    const relation = isSameUser ? person.relation : 'none';
    const block = person.isBlocked ? { isBlockPending: true } : {};
    await people.put({ ...person, relation, ...block });
  }

  const conversations = tx.objectStore('conversations');
  const messages = tx.objectStore('messages');
  const byChat = Map.groupBy(backup.messages, ({ peer }) => peer);
  const added = { chats: 0, messages: 0 };
  for (const { peer, isArchived, mutedUntil } of backup.conversations) {
    const own = byChat.get(peer) ?? [];
    if (own.length === 0 || peer === us || (await conversations.getKey(peer))) continue;
    const id = groupIdOf(peer);
    if (id !== undefined) {
      const group = backup.groups.find((one) => one.id === id);
      if (!group || (await tx.objectStore('groups').getKey(id))) continue;
      await tx.objectStore('groups').put({ restoredFrom: backup.username, ...group });
    }
    let lastSeq = 0;
    for (let start = 0; start < own.length; start += BATCH) {
      const rows = own.slice(start, start + BATCH).map(({ seq: _, ...row }) => row as ChatMessage);
      const seqs = await Promise.all(rows.map((row) => messages.add(row)));
      lastSeq = seqs.at(-1) ?? lastSeq;
    }
    const options = {
      ...(isArchived ? { isArchived } : {}),
      ...(mutedUntil === undefined ? {} : { mutedUntil }),
    };
    await conversations.put({ peer, unread: 0, lastSeq, ...options });
    if (id === undefined && !(await people.getKey(peer))) await people.put(newPerson(peer, 'none'));
    added.chats += 1;
    added.messages += own.length;
  }
  return added;
}

/**
 * Adds the chats that the first device sent to this one after it was linked. Both belong to the same
 * account, so unlike in a restored backup groups go on, and the marks for compared numbers count.
 */
export async function addHistory(
  tx: WriteTransaction,
  us: string,
  { username, conversations, messages, contacts, people, groups }: Backup,
): Promise<{ chats: number; messages: number }> {
  const added = { chats: 0, messages: 0 };
  if (username !== us) return added;
  const contactStore = tx.objectStore('contacts');
  for (const contact of contacts) {
    const known = await contactStore.get(contact.username);
    const isSame =
      !known ||
      (!known.newIdentity &&
        equalBytes(known.identity.identityKey, contact.identity.identityKey) &&
        equalBytes(known.identity.signingKey, contact.identity.signingKey));
    if (contact.username !== us && isSame) await contactStore.put({ ...known, ...contact });
  }
  const peopleStore = tx.objectStore('people');
  for (const person of people) {
    if (await peopleStore.getKey(person.username)) continue;
    await peopleStore.put(person);
  }
  for (const group of groups) {
    if (await tx.objectStore('groups').getKey(group.id)) continue;
    await tx.objectStore('groups').put(group);
  }

  const store = tx.objectStore('messages');
  const newest = new Map<string, number>();
  for (const [index, { seq: _, ...message }] of messages.entries()) {
    const { peer, id } = message;
    if (peer === us || (id !== null && (await store.index('byId').getKey([peer, id])))) continue;
    // Numbered again, because positions below a certain one are kept free for this.
    await store.add({ ...message, seq: index + 1 });
    newest.set(peer, index + 1);
    added.messages += 1;
  }
  const conversationStore = tx.objectStore('conversations');
  for (const conversation of conversations) {
    const lastSeq = newest.get(conversation.peer);
    const known = await conversationStore.get(conversation.peer);
    if (known || lastSeq === undefined) continue;
    await conversationStore.put({ ...conversation, unread: 0, lastSeq });
    added.chats += 1;
  }
  return added;
}

const STATUSES: MessageStatus[] = [
  'sent',
  'delivered',
  'read',
  'failed',
  'received',
  'unsupported',
  'unreadable',
  'event',
];
const PROBLEMS: Problem[] = [
  'identity_changed',
  'invalid_keys',
  'unknown_user',
  'unreadable',
  'blocked',
  'file_quota',
  'file_refused',
  'old_app',
];
const DELIVERIES: Delivery[] = ['sent', 'delivered', 'read', 'failed'];
const EVENTS: Exclude<ChatEvent['kind'], 'timer' | 'call'>[] = [
  'contact-request',
  'contact-accepted',
  'created',
  'invited',
  'joined',
  'left',
  'removed',
  'info',
  'admin',
  'not-admin',
  'device-added',
  'device-removed',
];
const RELATIONS: Person['relation'][] = ['requested', 'incoming', 'accepted', 'declined', 'none'];
/** Our own forms: a message, one in a group, an event, and one that could not be read. */
const MESSAGE_ID = /^([a-z0-9_]{3,32}:|event:|server:)?[0-9a-f-]{32,64}$/;

function parseMessage(value: Fields): ChatMessage {
  const { status, from, replyTo, version, reactions, deliveries, event, id, problem } = value;
  const { serverUntil, file } = value;
  // What was waiting is not sent from here, because the other device may still do it.
  const known = status === 'sending' ? 'failed' : oneOf(STATUSES, status);
  return {
    seq: count(value['seq']),
    peer: chatName(value['peer']),
    id: id === null ? null : need(typeof id === 'string' && MESSAGE_ID.test(id) && id),
    status: known,
    text: text(value['text'], MAX_TEXT),
    sentAt: count(value['sentAt']),
    problem: problem === null ? null : oneOf(PROBLEMS, problem),
    ...(serverUntil === undefined ? {} : { serverUntil: count(serverUntil) }),
    ...(from === undefined ? {} : { from: need(isName(from) && from) }),
    ...(replyTo === undefined ? {} : { replyTo: text(replyTo, 100) }),
    // Only what is needed to fetch it. The content is not in the backup.
    ...(file === undefined ? {} : { file: need(decodeFile(file) ?? false) }),
    ...(version === undefined ? {} : { version: count(version) }),
    ...(value['isForwarded'] === true ? { isForwarded: true } : {}),
    ...(value['isDeleted'] === true ? { isDeleted: true } : {}),
    ...(value['isPinned'] === true ? { isPinned: true } : {}),
    ...(value['isLate'] === true ? { isLate: true } : {}),
    ...(reactions === undefined ? {} : { reactions: byUser(reactions, parseReaction) }),
    ...(deliveries === undefined ? {} : { deliveries: byUser(deliveries, parseDelivery) }),
    ...(known === 'event' ? { event: parseEvent(event) } : {}),
  };
}

function parseReaction(value: unknown) {
  const { emoji, at } = fieldsOf(value);
  const valid = emoji === null || (typeof emoji === 'string' && EMOJI.test(emoji));
  need(valid);
  return { emoji: emoji as string | null, at: count(at) };
}

const parseDelivery = (value: unknown): Delivery =>
  value === 'sending' ? 'failed' : oneOf(DELIVERIES, value);

function parseEvent(value: unknown): ChatEvent {
  const { kind, by: name, user, expiresIn } = fieldsOf(value);
  const by = need(isName(name) && name);
  if (kind === 'timer') {
    return {
      kind,
      by,
      expiresIn: expiresIn === null ? null : need(isLifetime(expiresIn) && expiresIn),
    };
  }
  return {
    kind: oneOf(EVENTS, kind),
    by,
    ...(user === undefined ? {} : { user: need(isName(user) && user) }),
  };
}

function parseConversation(value: Fields): Conversation {
  const { mutedUntil } = value;
  return {
    peer: chatName(value['peer']),
    unread: 0,
    lastSeq: 0,
    ...(value['isArchived'] === true ? { isArchived: true } : {}),
    ...(mutedUntil === undefined ? {} : { mutedUntil: count(mutedUntil) }),
  };
}

function parsePerson(value: Fields): Person {
  const { username, relation, isBlocked, wasBlocked } = value;
  return {
    username: need(isName(username) && username),
    relation: oneOf(RELATIONS, relation),
    isBlocked: isBlocked === true,
    wasBlocked: wasBlocked === true,
    name: cleanLine(text(value['name'], MAX_TEXT), LIMITS.name),
    about: cleanLine(text(value['about'], MAX_TEXT), LIMITS.about),
  };
}

/** New keys that the user had not accepted are left out. They are noticed again. */
function parseContact(value: Fields): Contact {
  const { username, identity, isVerified, verifiedAt } = value;
  return {
    username: need(isName(username) && username),
    identity: parseIdentity(identity),
    ...(isVerified === true && value['newIdentity'] === undefined ? { isVerified } : {}),
    ...(verifiedAt === undefined ? {} : { verifiedAt: count(verifiedAt) }),
  };
}

async function parseGroup(value: Fields): Promise<StoredGroup> {
  const { id, changes, restoredFrom } = value;
  const signed = listOf(changes, ({ body, signature }) => ({
    body: text(body, MAX_TEXT),
    signature: text(signature, 200),
  }));
  const groupId = need(typeof id === 'string' && HEX_ID.test(id) && id);
  need(signed.length <= MAX_CHANGES);
  const opened = await openChanges(signed);
  // Every signature is checked again, and so are the rules of the group.
  need(opened.length === signed.length && viewGroup(groupId, opened) !== undefined);
  return {
    id: groupId,
    changes: opened,
    settled: [],
    changedAt: count(value['changedAt']),
    ...(restoredFrom === undefined
      ? {}
      : { restoredFrom: need(isName(restoredFrom) && restoredFrom) }),
  };
}

function parseIdentity(value: unknown): PublicIdentity {
  const { identityKey, signingKey } = fieldsOf(value);
  return { identityKey: publicKey(identityKey), signingKey: publicKey(signingKey) };
}

type Fields = Record<string, unknown>;

/** Returns the value unless it is false. */
function need<T>(value: T | false): T {
  if (value === false) throw new InvalidBackupError('The backup is damaged');
  return value;
}

const fieldsOf = (value: unknown): Fields =>
  need(typeof value === 'object' && value !== null && (value as Fields));

const listOf = <T>(value: unknown, parse: (item: Fields) => T): T[] =>
  need(Array.isArray(value) && value).map((item) => parse(fieldsOf(item)));

const byUser = <T>(value: unknown, parse: (item: unknown) => T): Record<string, T> =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).map(([name, item]) => [
      need(isName(name) && name),
      parse(item),
    ]),
  );

const isName = (value: unknown): value is string => typeof value === 'string' && isUsername(value);

const count = (value: unknown): number =>
  need(Number.isSafeInteger(value) && Number(value) >= 0 && Number(value));

const text = (value: unknown, maxLength: number): string =>
  need(typeof value === 'string' && value.length <= maxLength && value);

const publicKey = (value: unknown) =>
  need(
    value instanceof Uint8Array && value.length === KEY_BYTES && (value as Uint8Array<ArrayBuffer>),
  );

const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T =>
  need(allowed.includes(value as T) && (value as T));

function chatName(value: unknown): string {
  const group = typeof value === 'string' ? groupIdOf(value) : undefined;
  return need(
    typeof value === 'string' &&
      (group === undefined ? isUsername(value) : HEX_ID.test(group)) &&
      value,
  );
}
