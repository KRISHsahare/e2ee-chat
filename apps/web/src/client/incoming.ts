/**
 * What happens with the content of a decrypted message. All of it is saved in one transaction with
 * the new ratchet state, by KeyStore.saveReceived.
 */
import type { Content, GroupContext, MessageChange } from './content.ts';
import { type GroupView, mergeChanges, viewGroup } from './groups.ts';
import {
  addEvent,
  addMessage,
  applyTimer,
  authorOf,
  changeMessage,
  fieldsOf,
  hasKeys,
  isMuted,
  mayManage,
  mergeGroup,
  personOf,
  putMessage,
  queue,
  queueLog,
  setDelivery,
} from './records.ts';
import {
  type ChatMessage,
  type Notice,
  type ReceivedMessage,
  type WriteTransaction,
  groupChat,
} from './schema.ts';

/** Changes and messages that came too early are kept, but not without end. */
const MAX_EARLY = 1000;
const MAX_HELD = 200;
/** How long a member may take to hear about a change before we tell them ourselves. */
const PATIENCE_MS = 30_000;
const ANSWER_AGAIN_MS = 5000;

export interface Context {
  /** Our own username. */
  us: string;
  /** What we asked or told others about groups since the page was opened, so we do it only once. */
  asked: Map<string, number>;
}

export interface Effects {
  /** The chats that changed. */
  chats: Set<string>;
  notice: Notice | null;
}

export async function applyIncoming(
  tx: WriteTransaction,
  context: Context,
  message: ReceivedMessage,
): Promise<Effects> {
  const { peer, id, sentAt, content, isLate } = message;
  const effects: Effects = { chats: new Set([peer]), notice: null };
  const person = await personOf(tx, peer);
  const isPrivateText =
    content.type === 'unsupported' || (isMessage(content) && content.in === undefined);
  const isUnwanted = person.isBlocked || (person.relation === 'declined' && !isAboutGroup(content));
  // Remembered, so that it is recognised if the server repeats it. Messages have their own index.
  if (!isPrivateText || isUnwanted) await tx.objectStore('handledReceipts').put({ peer, id });
  if (isUnwanted) return effects;

  if ('in' in content) {
    await applyInGroup(
      tx,
      context,
      { from: peer, sentAt, content, in: content.in, ...(isLate ? { isLate } : {}) },
      effects,
    );
    return effects;
  }
  switch (content.type) {
    case 'text':
    case 'file':
    case 'unsupported':
      await receiveText(tx, message, effects);
      break;
    case 'receipt':
    case 'read':
      for (const messageId of content.ids) {
        const ours = await find(tx, peer, messageId);
        if (ours) {
          await setDelivery(tx, ours, peer, content.type === 'read' ? 'read' : 'delivered');
        }
      }
      break;
    case 'edit':
    case 'delete':
    case 'reaction':
    case 'pin':
      if (person.relation !== 'none') await receiveChange(tx, context, peer, message, content);
      break;
    case 'timer':
      if (await receiveTimer(tx, peer, peer, content)) await noticeStranger(tx, peer);
      break;
    case 'contact':
      await receiveContact(tx, message, content.action, effects);
      break;
    case 'profile':
      if (person.relation !== 'none') {
        const { name, about } = content;
        await tx.objectStore('people').put({ ...person, name, about });
      }
      break;
    case 'group-log':
      await receiveLog(tx, context, message, content.group, effects);
      break;
    case 'group-sync':
      await answerSync(tx, context, peer, content.group);
      break;
  }
  return effects;
}

const isMessage = (content: Content) => content.type === 'text' || content.type === 'file';

const receiveTimer = (
  tx: WriteTransaction,
  chat: string,
  by: string,
  { expiresIn, at }: Extract<Content, { type: 'timer' }>,
) =>
  // Nobody can fix it for all time with a date in the future.
  applyTimer(tx, { chat, by, expiresIn, at: Math.min(at, Date.now()) }, true);

const isAboutGroup = (content: Content) =>
  'in' in content || content.type === 'group-log' || content.type === 'group-sync';

const find = (tx: WriteTransaction, chat: string, id: string) =>
  tx.objectStore('messages').index('byId').get([chat, id]);

async function receiveText(
  tx: WriteTransaction,
  { peer, id, sentAt, content, isLate }: ReceivedMessage,
  effects: Effects,
): Promise<void> {
  const isText = isMessage(content);
  const row = {
    ...fieldsOf(isText ? content : {}),
    peer,
    id,
    status: isText ? 'received' : 'unsupported',
    sentAt,
    problem: null,
    ...(isLate ? { isLate } : {}),
  } as const;
  if (!(await addIncoming(tx, row))) return;
  await tx.objectStore('receipts').put({ peer, id });
  const relation = await noticeStranger(tx, peer);
  await tell(tx, effects, {
    kind: relation === 'incoming' ? 'request' : 'message',
    chat: peer,
    from: peer,
    ...noticeFields(row),
  });
}

/** Someone wrote. Returns what they are to us now. */
export async function noticeStranger(tx: WriteTransaction, peer: string) {
  const person = await personOf(tx, peer);
  const { relation } = person;
  // An answer to our request is as good as accepting it.
  const next = relation === 'none' ? 'incoming' : relation === 'requested' ? 'accepted' : relation;
  if (next !== relation) await tx.objectStore('people').put({ ...person, relation: next });
  return next;
}

const noticeFields = ({
  text,
  file,
  expiresIn,
}: Pick<ChatMessage, 'text' | 'file' | 'expiresIn'>) => ({
  text: expiresIn === undefined ? text : '',
  ...(file ? { file: { kind: file.kind } } : {}),
});

/**
 * Adds a message from someone else, with the changes that arrived before it. Returns false if it is
 * already there.
 */
export async function addIncoming(
  tx: WriteTransaction,
  message: Omit<ChatMessage, 'seq'>,
): Promise<boolean> {
  const { peer, id } = message;
  if (id === null || (await find(tx, peer, id))) return false;
  let row = await addMessage(tx, message, true);
  const early = tx.objectStore('early');
  for (const { seq, from, sentAt, change } of await early.index('byMessage').getAll([peer, id])) {
    await early.delete(seq);
    const author = message.from ?? peer;
    row = changeMessage(row, change, { by: from, author, at: sentAt }) ?? row;
  }
  await putMessage(tx, row);
  return true;
}

async function receiveChange(
  tx: WriteTransaction,
  { us }: Context,
  chat: string,
  { peer: from, sentAt }: { peer: string; sentAt: number },
  change: MessageChange,
): Promise<void> {
  const message = await find(tx, chat, change.id);
  if (!message) {
    // Deleted here, so nothing about it may come back.
    if (await tx.objectStore('handledReceipts').getKey([chat, change.id])) return;
    // In a group, the reaction of one member can overtake the message of another.
    const early = tx.objectStore('early');
    if ((await early.count()) >= MAX_EARLY) return;
    await early.add({ chat, id: change.id, from, sentAt, change } as never);
    return;
  }
  const changed = changeMessage(message, change, {
    by: from,
    author: authorOf(message, us),
    at: sentAt,
  });
  if (changed) await putMessage(tx, changed);
}

async function receiveContact(
  tx: WriteTransaction,
  { peer, id }: ReceivedMessage,
  action: 'request' | 'accept',
  effects: Effects,
): Promise<void> {
  const person = await personOf(tx, peer);
  const { relation } = person;
  const put = (next: 'incoming' | 'accepted') =>
    tx.objectStore('people').put({ ...person, relation: next });
  if (relation === 'requested') {
    await put('accepted');
    await addEvent(tx, peer, id, { kind: 'contact-accepted', by: peer }, true);
    await tell(tx, effects, { kind: 'accepted', chat: peer, from: peer, text: '' });
  } else if (action === 'request' && relation === 'none') {
    await put('incoming');
    await addEvent(tx, peer, id, { kind: 'contact-request', by: peer }, true);
    await tell(tx, effects, { kind: 'request', chat: peer, from: peer, text: '' });
  } else if (action === 'request' && relation === 'accepted') {
    // They lost track of us, for example by removing the contact.
    await queue(tx, peer, { type: 'contact', action: 'accept' });
  }
}

/** Tells the user, unless the chat is muted. */
async function tell(tx: WriteTransaction, effects: Effects, notice: Notice): Promise<void> {
  const conversation = await tx.objectStore('conversations').get(notice.chat);
  if (!isMuted(conversation)) effects.notice = notice;
}

interface GroupMessage {
  from: string;
  sentAt: number;
  content: Extract<Content, { in?: GroupContext }>;
  in: GroupContext;
  isLate?: true;
}

async function applyInGroup(
  tx: WriteTransaction,
  context: Context,
  { from, sentAt, content, in: { group, head }, isLate }: GroupMessage,
  effects: Effects,
): Promise<void> {
  const stored = await tx.objectStore('groups').get(group);
  const view = stored && viewGroup(group, stored.changes);
  if (!view || stored.restoredFrom) return;
  if (!stored.changes.some(({ hash }) => hash === head)) {
    // Sent after a change that we do not know. It may decide whether this counts, so wait for it.
    const held = tx.objectStore('held');
    if ((await held.index('byGroup').count(group)) < MAX_HELD) {
      await held.add({ group, from, sentAt, content } as never);
    }
    await askForLog(tx, context, from, group, head);
    return;
  }
  const member = view.members.get(from);
  const identity = (await tx.objectStore('contacts').get(from))?.identity;
  if (!member?.hasJoined || !hasKeys(identity, member)) return;
  if (!view.members.get(context.us)?.hasJoined) return;
  if (head !== view.head && Date.now() - stored.changedAt > PATIENCE_MS) {
    const key = `told/${from}/${group}/${String(stored.changes.length)}`;
    if (!context.asked.has(key)) {
      context.asked.set(key, Date.now());
      await queueLog(tx, from, group, stored.changes, member);
    }
  }

  const chat = groupChat(group);
  effects.chats.add(chat);
  switch (content.type) {
    case 'text':
    case 'file': {
      if (content.id === undefined) return;
      const id = `${from}:${content.id}`;
      const row = {
        ...fieldsOf(content),
        peer: chat,
        id,
        from,
        status: 'received',
        sentAt,
        problem: null,
        ...(isLate ? { isLate } : {}),
      } as const;
      if (!(await addIncoming(tx, row))) return;
      await tx.objectStore('receipts').put({ peer: from, id, in: { group, head: view.head } });
      const about = { groupName: view.name, ...noticeFields(row) };
      await tell(tx, effects, { kind: 'message', chat, from, ...about });
      return;
    }
    case 'receipt':
    case 'read':
      for (const id of content.ids) {
        const ours = id.startsWith(`${context.us}:`) ? await find(tx, chat, id) : undefined;
        if (ours?.deliveries) {
          await setDelivery(tx, ours, from, content.type === 'read' ? 'read' : 'delivered');
        }
      }
      return;
    case 'timer':
      if (mayManage(view, from)) await receiveTimer(tx, chat, from, content);
      return;
    case 'pin':
      if (!mayManage(view, from)) return;
  }
  await receiveChange(tx, context, chat, { peer: from, sentAt }, content);
}

async function askForLog(
  tx: WriteTransaction,
  { asked }: Context,
  peer: string,
  group: string,
  about: string,
): Promise<void> {
  const key = `asked/${peer}/${group}/${about}`;
  if (asked.has(key)) return;
  asked.set(key, Date.now());
  await queue(tx, peer, { type: 'group-sync', group });
}

async function answerSync(
  tx: WriteTransaction,
  { asked }: Context,
  peer: string,
  group: string,
): Promise<void> {
  const stored = await tx.objectStore('groups').get(group);
  if (stored?.restoredFrom) return;
  const member = stored && viewGroup(group, stored.changes)?.members.get(peer);
  const key = `answered/${peer}/${group}`;
  if (!member || Date.now() - (asked.get(key) ?? 0) < ANSWER_AGAIN_MS) return;
  asked.set(key, Date.now());
  await queueLog(tx, peer, group, stored.changes, member);
}

async function receiveLog(
  tx: WriteTransaction,
  context: Context,
  { peer, changes = [] }: ReceivedMessage,
  group: string,
  effects: Effects,
): Promise<void> {
  const old = await tx.objectStore('groups').get(group);
  if (!old) {
    // Only contacts can invite us.
    const { relation } = await personOf(tx, peer);
    if (relation !== 'accepted' && relation !== 'requested') return;
  }
  const { changes: merged, hasGap } = mergeChanges(group, old?.changes ?? [], changes);
  // The end of a group that we left and deleted.
  const view = viewGroup(group, merged);
  const wasIn = view?.path.some(({ content: { by } }) => by === context.us);
  if (!old && wasIn && !view?.members.has(context.us)) return;
  if (merged.length !== (old?.changes.length ?? 0)) {
    const { before, after } = await mergeGroup(tx, context.us, group, merged);
    const chat = groupChat(group);
    effects.chats.add(chat);
    const news = after && describeNews(context.us, before, after);
    if (news) await tell(tx, effects, { kind: 'group', chat, groupName: after.name, ...news });
    if (after) await tellTimer(tx, context.us, group, before, after);
  }
  if (hasGap) {
    await askForLog(tx, context, peer, group, String(merged.length));
    return;
  }
  const hashes = new Set(merged.map(({ hash }) => hash));
  const held = tx.objectStore('held');
  for (const { seq, from, sentAt, content } of await held.index('byGroup').getAll(group)) {
    if (!content.in) continue;
    const isKnown = hashes.has(content.in.head);
    // The sender told us everything they know, and it still does not fit.
    if (isKnown || from === peer) await held.delete(seq);
    if (isKnown) {
      await applyInGroup(tx, context, { from, sentAt, content, in: content.in }, effects);
    }
  }
}

/** New members do not know yet how long messages stay. Every administrator tells them. */
async function tellTimer(
  tx: WriteTransaction,
  us: string,
  group: string,
  before: GroupView | undefined,
  after: GroupView,
): Promise<void> {
  const timer = await tx.objectStore('timers').get(groupChat(group));
  if (!timer || !mayManage(after, us)) return;
  const { expiresIn, at } = timer;
  for (const [peer, { hasJoined, ...expects }] of after.members) {
    if (!hasJoined || peer === us || before?.members.get(peer)?.hasJoined) continue;
    const context = { group, head: after.head };
    const { identityKey, signingKey } = expects;
    const options = { expects: { identityKey, signingKey } };
    await queue(tx, peer, { type: 'timer', expiresIn, at, in: context }, options);
  }
}

/** Only what concerns us is worth an interruption. */
function describeNews(us: string, before: GroupView | undefined, after: GroupView) {
  const known = new Set(before?.path.map(({ hash }) => hash));
  const news = after.path.findLast(
    ({ hash, content: { action, by } }) =>
      !known.has(hash) && by !== us && 'user' in action && action.user === us,
  )?.content;
  if (!news) return undefined;
  switch (news.action.do) {
    case 'invite':
      return { from: news.by, text: 'invited you to the group' };
    case 'remove':
      return { from: news.by, text: 'removed you from the group' };
    case 'role':
      return {
        from: news.by,
        text: news.action.isAdmin
          ? 'made you an administrator'
          : 'took away your administrator role',
      };
    default:
      return undefined;
  }
}
