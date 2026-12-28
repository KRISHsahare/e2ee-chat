/**
 * Steps shared by everything that changes stored data. Each works inside a transaction of KeyStore,
 * so it must not wait for anything but the database.
 */
import type { PublicIdentity } from '@e2ee-chat/crypto';
import type {
  Content,
  FileContent,
  GroupContext,
  MessageChange,
  OwnContent,
  TextContent,
} from './content.ts';
import { equalBytes, toBase64, toHex } from './encoding.ts';
import { IdentityChangedError, SendError } from './errors.ts';
import {
  type Change,
  type GroupView,
  type MemberKeys,
  NEWEST_GROUP,
  isAdmin,
  viewGroup,
} from './groups.ts';
import {
  type Account,
  type ChatEvent,
  type ChatMessage,
  type Contact,
  type Conversation,
  DEFAULT_SETTINGS,
  type Delivery,
  type OutboxEntry,
  type Person,
  type Problem,
  type StoredGroup,
  type Timer,
  type WriteTransaction,
  groupChat,
  groupIdOf,
  isIncoming,
  newPerson,
} from './schema.ts';

/** The server accepts 32 KiB. This leaves room for the header and the JSON around the changes. */
const MAX_LOG_LENGTH = 26 * 1024;

export const RESTORED = 'This group comes from a backup, and can only be read';

/** The position of every message in one chat. */
export const allOf = (peer: string, first = 0) =>
  IDBKeyRange.bound([peer, first], [peer, Infinity]);

export const authorOf = (message: ChatMessage, us: string): string =>
  message.from ?? (isIncoming(message) ? message.peer : us);

/** Adds a message at the end of its chat, which brings the chat to the top. */
export async function addMessage(
  tx: WriteTransaction,
  message: Omit<ChatMessage, 'seq'>,
  isUnread: boolean,
): Promise<ChatMessage> {
  const { peer } = message;
  const seq = await tx.objectStore('messages').add(message as ChatMessage);
  const conversations = tx.objectStore('conversations');
  const old = await conversations.get(peer);
  const { isArchived, ...kept } = old ?? { peer, unread: 0, lastSeq: seq };
  const next: Conversation = { ...kept, lastSeq: seq };
  // Something new brings an archived chat back, unless the user does not want to hear about it.
  if (isArchived && isMuted(old)) next.isArchived = true;
  if (isUnread) {
    if (next.unread === 0) next.firstUnread = seq;
    next.unread += 1;
  }
  await conversations.put(next);
  return { ...message, seq };
}

export const isMuted = (conversation: Conversation | undefined) =>
  (conversation?.mutedUntil ?? 0) > Date.now();

export async function putMessage(tx: WriteTransaction, message: ChatMessage): Promise<void> {
  if (message.isDeleted) await tx.objectStore('files').delete(message.seq);
  await tx.objectStore('messages').put({ ...message, revision: (message.revision ?? 0) + 1 });
}

/** What makes a message, without what this device knows about it. */
export const fieldsOf = (
  message: Partial<Pick<ChatMessage, 'text' | 'replyTo' | 'isForwarded' | 'file' | 'expiresIn'>>,
) => {
  const { text = '', replyTo, isForwarded, file, expiresIn } = message;
  return {
    text,
    ...(replyTo === undefined ? {} : { replyTo }),
    ...(isForwarded ? { isForwarded } : {}),
    ...(file ? { file } : {}),
    ...(expiresIn === undefined ? {} : { expiresIn }),
  };
};

/** What we send for one of our messages. */
export function contentOf(message: ChatMessage): TextContent | FileContent {
  const { file, ...fields } = fieldsOf(message);
  return file ? { type: 'file', file, ...fields } : { type: 'text', ...fields };
}

/** From now on the time runs until the message is deleted here. Does nothing if it runs already. */
export async function startTimer(tx: WriteTransaction, message: ChatMessage): Promise<ChatMessage> {
  const { seq, expiresIn, disappearsAt } = message;
  if (expiresIn === undefined || disappearsAt !== undefined) return message;
  const at = Date.now() + expiresIn * 1000;
  await tx.objectStore('disappearing').put({ seq, at });
  return { ...message, disappearsAt: at };
}

/** Deletes one message with everything that belongs to it. */
export async function deleteRow(tx: WriteTransaction, message: ChatMessage): Promise<void> {
  const { seq, file, expiresIn } = message;
  await tx.objectStore('messages').delete(seq);
  if (expiresIn !== undefined) await tx.objectStore('disappearing').delete(seq);
  if (!file) return;
  await tx.objectStore('files').delete(seq);
  const uploads = tx.objectStore('uploads');
  if ((await uploads.getKey(seq)) === undefined) return;
  // Nobody was told about the file, but a part of it may be on the server.
  await uploads.delete(seq);
  await tx.objectStore('removals').put({ token: file.token });
}

/** Removes a message, and the chat with its last one. Groups that we are in stay. */
export async function removeMessage(tx: WriteTransaction, message: ChatMessage): Promise<void> {
  const messages = tx.objectStore('messages');
  await deleteRow(tx, message);
  const conversations = tx.objectStore('conversations');
  const conversation = await conversations.get(message.peer);
  if (conversation?.lastSeq !== message.seq) return;
  const newest = await messages.index('byPeer').openKeyCursor(allOf(message.peer), 'prev');
  if (newest) await conversations.put({ ...conversation, lastSeq: newest.primaryKey });
  else await conversations.delete(message.peer);
}

export async function addEvent(
  tx: WriteTransaction,
  chat: string,
  id: string,
  event: ChatEvent,
  isUnread: boolean,
): Promise<void> {
  const row = {
    peer: chat,
    id,
    status: 'event',
    text: '',
    sentAt: Date.now(),
    problem: null,
    event,
  } as const;
  await addMessage(tx, row, isUnread);
}

type QueueOptions = Pick<OutboxEntry, 'expects' | 'device' | 'messageId'> & {
  messageSeq?: number | null;
};

/** Puts something in the outbox for one user. */
export async function queue(
  tx: WriteTransaction,
  peer: string,
  content: Content,
  { messageSeq = null, ...options }: QueueOptions = {},
): Promise<void> {
  const entry = { peer, content, payload: null, messageSeq, ...options };
  await tx.objectStore('outbox').add(entry as unknown as OutboxEntry);
}

/** Tells our other devices something. Does nothing if there are none. */
export async function queueOwn(
  tx: WriteTransaction,
  us: string,
  own: OwnContent,
  options: QueueOptions = {},
): Promise<void> {
  const account = await tx.objectStore('account').get('account');
  if (hasOtherDevices(account)) await queue(tx, us, { type: 'own', own }, options);
}

/** The list was checked before it was saved. */
export function hasOtherDevices(account: Account | undefined): boolean {
  if (!account?.deviceList) return false;
  return (JSON.parse(account.deviceList.body) as { devices: unknown[] }).devices.length > 1;
}

/** Tells our other devices what we did in a chat. It has the same ID as what others got. */
export const queueSent = (
  tx: WriteTransaction,
  us: string,
  chat: string,
  content: Exclude<Content, { type: 'own' }>,
  { id = newMessageId(), sentAt = Date.now() }: { id?: string; sentAt?: number } = {},
): Promise<void> => queueOwn(tx, us, { do: 'sent', chat, id, sentAt, content }, { messageId: id });

export const newMessageId = () => toHex(crypto.getRandomValues(new Uint8Array(16)));

/** Saves what the user decided about someone, here and on the other devices. */
export async function decideAbout(tx: WriteTransaction, us: string, person: Person): Promise<void> {
  await tx.objectStore('people').put({ ...person, decidedAt: Date.now() });
  const { username, relation, isBlocked, name, about } = person;
  const synced = { username, relation, isBlocked, name, about };
  await queueOwn(tx, us, { do: 'person', person: synced });
}

interface Audience {
  recipients: { peer: string; expects?: MemberKeys }[];
  /** Belongs into everything sent to a group. */
  context: { in?: GroupContext };
}

/** Everyone who gets what we send to a chat. Throws if we must not send anything there. */
export async function audienceOf(
  tx: WriteTransaction,
  us: string,
  chat: string,
): Promise<Audience> {
  const id = groupIdOf(chat);
  if (id === undefined) {
    checkNotBlocked(await tx.objectStore('contacts').get(chat));
    if ((await tx.objectStore('people').get(chat))?.isBlocked) {
      throw new SendError('You have blocked this user');
    }
    return { recipients: [{ peer: chat }], context: {} };
  }
  const stored = await tx.objectStore('groups').get(id);
  if (stored?.restoredFrom) throw new SendError(RESTORED);
  const view = stored && viewGroup(id, stored.changes);
  if (!view?.members.get(us)?.hasJoined) throw new SendError('You are not in this group');
  const recipients = [];
  for (const [peer, { hasJoined, identityKey, signingKey }] of view.members) {
    if (!hasJoined || peer === us) continue;
    if ((await tx.objectStore('people').get(peer))?.isBlocked) continue;
    recipients.push({ peer, expects: { identityKey, signingKey } });
  }
  return { recipients, context: { in: { group: id, head: view.head } } };
}

/** Sets how long messages stay, and writes that into the chat. Returns false if it is outdated. */
export async function applyTimer(
  tx: WriteTransaction,
  { chat, at, ...rest }: Timer,
  isUnread: boolean,
): Promise<boolean> {
  const timers = tx.objectStore('timers');
  const old = await timers.get(chat);
  if (old && old.at >= at) return false;
  await timers.put({ chat, at, ...rest });
  const { expiresIn, by } = rest;
  if (expiresIn !== null) await tx.objectStore('drafts').delete(chat);
  if ((old?.expiresIn ?? null) === expiresIn) return true;
  const event = { kind: 'timer', by, expiresIn } as const;
  await addEvent(tx, chat, `event:${crypto.randomUUID()}`, event, isUnread);
  return true;
}

/** Records that we want to be in contact with someone, and tells them our name if they are new. */
export async function reachOut(tx: WriteTransaction, us: string, username: string): Promise<void> {
  const person = await personOf(tx, username);
  if (person.relation === 'requested' || person.relation === 'accepted') return;
  const relation = person.relation === 'incoming' ? 'accepted' : 'requested';
  await decideAbout(tx, us, { ...person, relation });
  const profile = await profileOf(tx);
  if (profile.name !== '' || profile.about !== '') await queue(tx, username, profile);
}

/**
 * Tells a contact which groups our app understands, once. Without that they cannot invite us to a
 * large one. It goes through the encrypted chat, so the server does not learn it.
 */
export async function tellGroups(tx: WriteTransaction, us: string, username: string) {
  const person = await personOf(tx, username);
  if (username === us || person.relation !== 'accepted' || person.isBlocked) return;
  if (person.toldGroups === NEWEST_GROUP) return;
  // Groups are managed on the first device, which also speaks for the account.
  if ((await tx.objectStore('account').get('account'))?.linkedTo) return;
  await tx.objectStore('people').put({ ...person, toldGroups: NEWEST_GROUP });
  await queue(tx, username, await profileOf(tx));
}

/** What our contacts are told about us. */
export async function profileOf(tx: WriteTransaction) {
  const { name, about } = (await tx.objectStore('settings').get('settings')) ?? DEFAULT_SETTINGS;
  return { type: 'profile', name, about, groups: NEWEST_GROUP } as const;
}

const ORDER: Delivery[] = ['sending', 'sent', 'delivered', 'read'];

/** Records how far one of our messages got. It never goes back, whatever order things arrive in. */
export async function setDelivery(
  tx: WriteTransaction,
  message: ChatMessage,
  user: string,
  delivery: Delivery,
  problem: Problem | null = null,
): Promise<void> {
  const old = message.deliveries ? message.deliveries[user] : message.status;
  const oldStep = ORDER.indexOf(old as Delivery);
  const isLater = delivery === 'failed' ? old === 'sending' : ORDER.indexOf(delivery) > oldStep;
  if (oldStep < 0 || !isLater) return;
  if (!message.deliveries) {
    await putMessage(tx, { ...message, status: delivery, problem });
    return;
  }
  const deliveries = { ...message.deliveries, [user]: delivery };
  const status = slowest(deliveries);
  await putMessage(tx, {
    ...message,
    deliveries,
    status,
    problem: status === 'failed' ? problem : null,
  });
}

/** What can be said about every member. Those who cannot be reached do not hold up the others. */
export function slowest(deliveries: Record<string, Delivery>): Delivery {
  const all = Object.values(deliveries);
  if (all.length === 0) return 'sent';
  const reached = all.filter((delivery) => delivery !== 'failed');
  const steps = reached.map((delivery) => ORDER.indexOf(delivery));
  return ORDER[Math.min(...steps)] ?? 'failed';
}

/** A message after a change, or undefined if its author may not make it or it came too late. */
export function changeMessage(
  message: ChatMessage,
  change: MessageChange,
  { by, author, at }: { by: string; author: string; at: number },
): ChatMessage | undefined {
  if (message.isDeleted || message.status === 'event' || message.status === 'unreadable') {
    return undefined;
  }
  switch (change.type) {
    case 'edit':
      if (by !== author || change.version <= (message.version ?? 0)) return undefined;
      return { ...message, text: change.text, version: change.version };
    case 'delete': {
      if (by !== author) return undefined;
      // Nothing of it stays, not even what it answered.
      const rest: ChatMessage = { ...message, text: '', isDeleted: true };
      delete rest.reactions;
      delete rest.replyTo;
      delete rest.isPinned;
      delete rest.pinTimes;
      delete rest.isForwarded;
      delete rest.file;
      return rest;
    }
    case 'reaction': {
      const last = message.reactions?.[by];
      if (last && last.at > at) return undefined;
      return {
        ...message,
        reactions: { ...message.reactions, [by]: { emoji: change.emoji, at } },
      };
    }
    case 'pin': {
      if ((message.pinTimes?.[by] ?? 0) > at) return undefined;
      const pinTimes = { ...message.pinTimes, [by]: at };
      return { ...message, isPinned: change.isPinned, pinTimes };
    }
  }
}

/** Sends every change to a group, in as many parts as needed. Also to our own other devices. */
export async function queueLog(
  tx: WriteTransaction,
  us: string,
  peer: string,
  group: string,
  changes: Change[],
  options: Pick<OutboxEntry, 'expects' | 'device'> = {},
): Promise<void> {
  const send = async (content: Extract<Content, { type: 'group-log' }>) => {
    if (peer !== us) return queue(tx, peer, content, options);
    const id = newMessageId();
    const own = { do: 'sent', chat: groupChat(group), id, sentAt: Date.now(), content } as const;
    return queueOwn(tx, us, own, options);
  };
  let part: { body: string; signature: string }[] = [];
  let length = 0;
  const flush = async () => {
    if (part.length > 0) await send({ type: 'group-log', group, changes: part });
    part = [];
    length = 0;
  };
  for (const { body, signature } of changes) {
    // Quotes and backslashes in the body take twice the space, and other letters up to three bytes.
    const size = new TextEncoder().encode(JSON.stringify({ body, signature })).length;
    if (length + size > MAX_LOG_LENGTH) await flush();
    part.push({ body, signature });
    length += size;
  }
  await flush();
}

export interface GroupUpdate {
  before: GroupView | undefined;
  after: GroupView | undefined;
  stored: StoredGroup;
}

/** Saves changes to a group and writes what happened into its chat. */
export async function mergeGroup(
  tx: WriteTransaction,
  us: string,
  id: string,
  changes: Change[],
): Promise<GroupUpdate> {
  const groups = tx.objectStore('groups');
  const old = await groups.get(id);
  const before = old && viewGroup(id, old.changes);
  const after = viewGroup(id, changes);
  const stored: StoredGroup = {
    id,
    settled: old?.settled ?? [],
    changes,
    changedAt: Date.now(),
  };
  await groups.put(stored);

  // Whoever is invited sees the chat from then on, not everything from before.
  const start = after?.path.findIndex(({ content: { action, by } }) =>
    action.do === 'create' ? by === us : action.do === 'invite' && action.user === us,
  );
  if (!after || start === undefined || start < 0) return { before, after, stored };
  const chat = groupChat(id);
  const known = new Set(before?.path.map(({ hash }) => hash));
  const messages = tx.objectStore('messages');
  for (const { hash } of before?.path ?? []) {
    if (after.path.some((change) => change.hash === hash)) continue;
    const row = await messages.index('byId').get([chat, eventId(hash)]);
    if (row) await removeMessage(tx, row);
  }
  for (const change of after.path.slice(start)) {
    if (known.has(change.hash)) continue;
    if (await messages.index('byId').getKey([chat, eventId(change.hash)])) continue;
    const { action, by } = change.content;
    const isAboutUs = 'user' in action && action.user === us && by !== us;
    await addEvent(tx, chat, eventId(change.hash), describe(change), isAboutUs);
  }
  return { before, after, stored };
}

const eventId = (hash: string) => `event:${hash}`;

function describe({ content: { action, by } }: Change): ChatEvent {
  switch (action.do) {
    case 'create':
      return { kind: 'created', by };
    case 'invite':
      return { kind: 'invited', by, user: action.user };
    case 'join':
      return { kind: 'joined', by };
    case 'leave':
      return { kind: 'left', by };
    case 'remove':
      return { kind: 'removed', by, user: action.user };
    case 'role':
      return { kind: action.isAdmin ? 'admin' : 'not-admin', by, user: action.user };
    case 'info':
      return { kind: 'info', by };
  }
}

/** Whether someone may pin messages in a group, and decide how long they stay. */
export const mayManage = (view: GroupView, user: string) => isAdmin(view, user);

/** Accepts any identity the first time, and only the same one after that. */
export function checkIdentity(
  username: string,
  known: PublicIdentity | undefined,
  seen: PublicIdentity,
): void {
  if (
    known &&
    !(
      equalBytes(known.identityKey, seen.identityKey) &&
      equalBytes(known.signingKey, seen.signingKey)
    )
  ) {
    throw new IdentityChangedError(username, seen);
  }
}

/** Throws IdentityChangedError while the user has not accepted the contact's new keys. */
export function checkNotBlocked(contact: Contact | undefined): void {
  if (contact?.newIdentity) throw new IdentityChangedError(contact.username, contact.newIdentity);
}

/** Whether an identity is the one that a group knows for this member. */
export const hasKeys = (identity: PublicIdentity | undefined, keys: MemberKeys): boolean =>
  identity !== undefined &&
  toBase64(identity.identityKey) === keys.identityKey &&
  toBase64(identity.signingKey) === keys.signingKey;

export const memberKeys = ({ identityKey, signingKey }: MemberKeys): MemberKeys => ({
  identityKey,
  signingKey,
});

export const messageOf = async (tx: WriteTransaction, { messageSeq }: OutboxEntry) =>
  messageSeq === null ? undefined : tx.objectStore('messages').get(messageSeq);

export async function failEntry(
  tx: WriteTransaction,
  entry: OutboxEntry,
  problem: Problem,
): Promise<void> {
  await tx.objectStore('outbox').delete(entry.seq);
  const message = await messageOf(tx, entry);
  if (message) await setDelivery(tx, message, entry.peer, 'failed', problem);
}

/** Gives up on a message whose file is not on the server yet. */
export const failMessage = (tx: WriteTransaction, message: ChatMessage, problem: Problem) =>
  putMessage(tx, { ...message, status: 'failed', problem });

/** Gives up on everything that waits for one user. It was meant for the keys they had then. */
export async function failWaiting(
  tx: WriteTransaction,
  peer: string,
  problem: Problem,
): Promise<void> {
  for (const entry of await tx.objectStore('outbox').getAll()) {
    if (entry.peer === peer) await failEntry(tx, entry, problem);
  }
  const uploads = tx.objectStore('uploads');
  for (const seq of await uploads.getAllKeys()) {
    const message = await tx.objectStore('messages').get(seq);
    if (message?.peer !== peer) continue;
    await uploads.delete(seq);
    await failMessage(tx, message, problem);
  }
}

export async function personOf(tx: WriteTransaction, username: string): Promise<Person> {
  return (await tx.objectStore('people').get(username)) ?? newPerson(username, 'none');
}
