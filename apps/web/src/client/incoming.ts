/**
 * What happens with the content of a decrypted message. All of it is saved in one transaction with
 * the new ratchet state, by KeyStore.saveReceived.
 */
import type { CallContent } from './call-content.ts';
import type { Content, GroupContext, MessageChange, OwnContent } from './content.ts';
import { fromBase64 } from './encoding.ts';
import { type GroupView, mergeChanges, viewGroup } from './groups.ts';
import {
  addEvent,
  addMessage,
  applyTimer,
  authorOf,
  changeMessage,
  failWaiting,
  fieldsOf,
  hasKeys,
  allOf,
  isMuted,
  mayManage,
  memberKeys,
  mergeGroup,
  personOf,
  putMessage,
  queue,
  queueLog,
  queueSent,
  setDelivery,
  slowest,
  startTimer,
  tellGroups,
} from './records.ts';
import {
  type ChatMessage,
  DEFAULT_SETTINGS,
  type Notice,
  type EarlyChange,
  type HeldMessage,
  type Person,
  type ReceivedMessage,
  type WriteTransaction,
  groupChat,
  isIncoming,
  isReadingMark,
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
  /** Our first device got this and passed it on. It also answers, so we do not. */
  isPassed?: true;
}

export interface Effects {
  /** The chats that changed. */
  chats: Set<string>;
  notice: Notice | null;
  /** From a contact. It is not saved, because only a call that goes on now can use it. */
  call?: CallContent;
  /** There are chats to fetch. */
  hasHistory?: true;
}

export async function applyIncoming(
  tx: WriteTransaction,
  context: Context,
  message: ReceivedMessage,
): Promise<Effects> {
  const { peer, id, sentAt, content, isLate, device } = message;
  const effects: Effects = { chats: new Set([peer]), notice: null };
  if (peer === context.us) {
    await tx.objectStore('handledReceipts').put({ peer, id });
    // Whatever else comes from one of our devices was not meant for this version.
    if (content.type === 'own') await applyOwn(tx, context, message, content.own, effects);
    return effects;
  }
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
      {
        from: peer,
        sentAt,
        content,
        in: content.in,
        ...(isLate ? { isLate } : {}),
        ...(device === undefined ? {} : { device }),
      },
      effects,
    );
    return effects;
  }
  switch (content.type) {
    case 'call':
      if (person.relation === 'accepted' && !context.isPassed) effects.call = content;
      break;
    case 'text':
    case 'file':
    case 'unsupported':
    case 'own': // Only our own devices may say this.
      await receiveText(tx, context, message, effects);
      break;
    case 'receipt':
    case 'read':
      for (const messageId of content.ids) {
        await receiveDelivery(tx, peer, messageId, peer, sentAt, content.type);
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
      await receiveContact(tx, context, message, content.action, effects);
      break;
    case 'profile':
      if (person.relation !== 'none') {
        const { name, about, groups } = content;
        // The server could deliver an old one after a newer one. A date in the future counts as now.
        const profileAt = Math.min(sentAt, Date.now());
        if (profileAt < (person.profileAt ?? 0)) break;
        const next: Person = { ...person, name, about, profileAt };
        // Without it, they use an old app again.
        delete next.groups;
        if (groups !== undefined) next.groups = groups;
        await tx.objectStore('people').put(next);
      }
      break;
    case 'group-log':
      await receiveLog(tx, context, message, content.group, effects);
      break;
    case 'group-sync':
      await answerSync(tx, context, message, content.group);
      break;
  }
  if (!context.isPassed) await tellGroups(tx, context.us, peer);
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

/** One of our messages got further. */
async function receiveDelivery(
  tx: WriteTransaction,
  chat: string,
  id: string,
  from: string,
  sentAt: number,
  type: 'receipt' | 'read',
): Promise<void> {
  const ours = await find(tx, chat, id);
  if (ours) await setDelivery(tx, ours, from, type === 'read' ? 'read' : 'delivered');
  // Written on another device, whose copy for this one is still on its way.
  else if (type === 'read') await keepEarly(tx, { chat, id, from, sentAt, change: { type, id } });
}

async function keepEarly(tx: WriteTransaction, early: Omit<EarlyChange, 'seq'>): Promise<void> {
  // Deleted here, so nothing about it may come back.
  if (await tx.objectStore('handledReceipts').getKey([early.chat, early.id])) return;
  const store = tx.objectStore('early');
  if ((await store.count()) < MAX_EARLY) await store.add(early as EarlyChange);
}

async function receiveText(
  tx: WriteTransaction,
  { isPassed }: Context,
  { peer, device, id, sentAt, content, isLate }: ReceivedMessage,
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
  if (!isPassed) {
    await tx.objectStore('receipts').put({ peer, id, ...(device === undefined ? {} : { device }) });
  }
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
 * Adds a message from someone else or one of our own devices, with what arrived about it before.
 * Returns false if it is already there.
 */
export async function addIncoming(
  tx: WriteTransaction,
  message: Omit<ChatMessage, 'seq'>,
  us?: string,
): Promise<boolean> {
  const { peer, id } = message;
  if (id === null || (await find(tx, peer, id))) return false;
  const store = tx.objectStore('early');
  const early = await store.index('byMessage').getAll([peer, id]);
  for (const { seq } of early) await store.delete(seq);
  const isOurs = us !== undefined;
  const wasSeen = isOurs || early.some(({ change }) => change.type === 'seen');
  let row = await addMessage(tx, message, !wasSeen);
  if (wasSeen) row = await startTimer(tx, row);
  const author = message.from ?? us ?? peer;
  for (const { from, sentAt, change } of early) {
    if (isReadingMark(change)) continue;
    row = changeMessage(row, change, { by: from, author, at: sentAt }) ?? row;
  }
  await putMessage(tx, row);
  for (const { from, change } of early) {
    if (change.type !== 'read' || !isOurs) continue;
    const saved = await find(tx, peer, id);
    if (saved) await setDelivery(tx, saved, from, 'read');
  }
  return true;
}

/** What another device of ours says. */
async function applyOwn(
  tx: WriteTransaction,
  context: Context,
  message: ReceivedMessage,
  own: OwnContent,
  effects: Effects,
): Promise<void> {
  const { us } = context;
  switch (own.do) {
    case 'sent':
      effects.chats.add(own.chat);
      await applySent(tx, context, message, own, effects);
      break;
    case 'passed': {
      const { from: peer, id, sentAt, content } = own;
      if (peer === us || (await find(tx, peer, id))) return;
      if (await tx.objectStore('handledReceipts').getKey([peer, id])) return;
      const { changes } = message;
      const inner = { peer, id, sentAt, content, ...(changes ? { changes } : {}) };
      const { chats, notice } = await applyIncoming(tx, { ...context, isPassed: true }, inner);
      for (const chat of chats) effects.chats.add(chat);
      effects.notice = notice;
      break;
    }
    case 'seen':
      effects.chats.add(own.chat);
      await applySeen(tx, us, own.chat, own.ids);
      break;
    case 'person': {
      const { person } = own;
      const old = await personOf(tx, person.username);
      if (person.username === us) return;
      const decidedAt = Math.min(message.sentAt, Date.now());
      // Held back by the server, or crossed with a newer decision. If in doubt, a block counts.
      if (decidedAt < (old.decidedAt ?? 0) && !person.isBlocked) return;
      const wasBlocked = old.wasBlocked || person.isBlocked;
      // Contacts tell their name to each device, so what this one heard counts more.
      const { name, about } = old.profileAt === undefined ? person : old;
      await tx.objectStore('people').put({
        ...old,
        ...person,
        name,
        about,
        wasBlocked,
        decidedAt: Math.max(decidedAt, old.decidedAt ?? 0),
      });
      if (person.isBlocked) await failWaiting(tx, person.username, 'blocked');
      effects.chats.add(person.username);
      break;
    }
    case 'keys': {
      const { username, keys } = own;
      const contacts = tx.objectStore('contacts');
      // What this device has seen itself counts more. The user compares it, not this app.
      if (username === us || (await contacts.getKey(username))) return;
      const [identityKey, signingKey] = [fromBase64(keys.identityKey), fromBase64(keys.signingKey)];
      await contacts.put({ username, identity: { identityKey, signingKey } });
      break;
    }
    case 'timer': {
      const { chat, by, expiresIn, at } = own;
      effects.chats.add(chat);
      await applyTimer(tx, { chat, by, expiresIn, at }, false);
      break;
    }
    case 'history': {
      const accounts = tx.objectStore('account');
      const account = await accounts.get('account');
      if (!account?.linkedTo) return;
      const historyFrom = [...(account.historyFrom ?? []), ...own.files];
      await accounts.put({ ...account, historyFrom }, 'account');
      effects.hasHistory = true;
    }
  }
}

/** Something that the user did on another device, and that others got from there. */
async function applySent(
  tx: WriteTransaction,
  context: Context,
  message: ReceivedMessage,
  { chat, id, sentAt, content }: Extract<OwnContent, { do: 'sent' }>,
  effects: Effects,
): Promise<void> {
  const { us } = context;
  const { device } = message;
  const from = device === undefined ? {} : { device };
  if ('in' in content) {
    if (chat !== groupChat(content.in.group)) return;
    await applyInGroup(
      tx,
      context,
      { from: us, sentAt, content, in: content.in, ...from },
      effects,
    );
    return;
  }
  switch (content.type) {
    case 'text':
    case 'file': {
      const row = {
        ...fieldsOf(content),
        peer: chat,
        id,
        status: 'sent',
        sentAt,
        problem: null,
      } as const;
      await addIncoming(tx, row, us);
      break;
    }
    case 'edit':
    case 'delete':
    case 'reaction':
    case 'pin':
      await receiveChange(tx, context, chat, { peer: us, sentAt }, content);
      break;
    case 'contact': {
      const kind = content.action === 'accept' ? 'contact-accepted' : 'contact-request';
      if (!(await find(tx, chat, id))) await addEvent(tx, chat, id, { kind, by: us }, false);
      break;
    }
    case 'profile': {
      const settings = tx.objectStore('settings');
      const old = (await settings.get('settings')) ?? DEFAULT_SETTINGS;
      await settings.put({ ...old, name: content.name, about: content.about }, 'settings');
      break;
    }
    case 'group-log':
      await receiveLog(tx, context, { ...message, content }, content.group, effects);
      break;
    case 'group-sync':
      await answerSync(tx, context, message, content.group);
  }
}

/** Read on another device, so it is not new here either. */
async function applySeen(
  tx: WriteTransaction,
  us: string,
  chat: string,
  ids: string[],
): Promise<void> {
  const found = [];
  for (const id of ids) {
    const message = await find(tx, chat, id);
    if (message) found.push(message);
    else
      await keepEarly(tx, { chat, id, from: us, sentAt: Date.now(), change: { type: 'seen', id } });
  }
  for (const message of found) {
    if (!isIncoming(message)) continue;
    const started = await startTimer(tx, message);
    if (started !== message) await putMessage(tx, started);
  }
  const conversations = tx.objectStore('conversations');
  const conversation = await conversations.get(chat);
  if (!conversation || conversation.unread === 0) return;
  const last = Math.max(0, ...found.map(({ seq }) => seq));
  const { firstUnread = 0, ...rest } = conversation;
  if (last < firstUnread) return;
  const later = await tx
    .objectStore('messages')
    .index('byPeer')
    .getAll(allOf(chat, last + 1));
  const unread = later.filter(
    (message) => isIncoming(message) || (message.event && message.event.by !== us),
  );
  const [first] = unread;
  await conversations.put({
    ...rest,
    unread: unread.length,
    ...(first ? { firstUnread: first.seq } : {}),
  });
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
    // In a group, the reaction of one member can overtake the message of another.
    await keepEarly(tx, { chat, id: change.id, from, sentAt, change });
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
  { isPassed }: Context,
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
  } else if (action === 'request' && relation === 'accepted' && !isPassed) {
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
  device?: string;
  sentAt: number;
  content: Extract<Content, { in?: GroupContext }>;
  in: GroupContext;
  isLate?: true;
}

async function applyInGroup(
  tx: WriteTransaction,
  context: Context,
  { from, device, sentAt, content, in: { group, head }, isLate }: GroupMessage,
  effects: Effects,
): Promise<void> {
  const stored = await tx.objectStore('groups').get(group);
  const view = stored && viewGroup(group, stored.changes);
  const ofDevice = device === undefined ? {} : { device };
  const isOurs = from === context.us;
  // Our first device tells us about the group by itself, but that may still be on its way.
  if (!view && isOurs) {
    await hold(tx, { group, from, sentAt, content, ...ofDevice });
    return;
  }
  if (!view || stored.restoredFrom) return;
  if (!stored.changes.some(({ hash }) => hash === head)) {
    // Sent after a change that we do not know. It may decide whether this counts, so wait for it.
    await hold(tx, { group, from, sentAt, content, ...ofDevice });
    await askForLog(tx, context, { peer: from, ...ofDevice }, group, head);
    return;
  }
  if (!view.members.get(context.us)?.hasJoined) return;
  if (isOurs) {
    await applyOwnInGroup(tx, context, view, group, { sentAt, content }, effects);
    return;
  }
  const member = view.members.get(from);
  const identity = (await tx.objectStore('contacts').get(from))?.identity;
  if (!member?.hasJoined || !hasKeys(identity, member)) return;
  if (head !== view.head && Date.now() - stored.changedAt > PATIENCE_MS) {
    const key = `told/${from}/${group}/${String(stored.changes.length)}`;
    if (!context.asked.has(key) && !context.isPassed) {
      context.asked.set(key, Date.now());
      await queueLog(tx, context.us, from, group, stored.changes, {
        expects: memberKeys(member),
        ...ofDevice,
      });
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
      if (!context.isPassed) {
        const place = { in: { group, head: view.head }, ...ofDevice };
        await tx.objectStore('receipts').put({ peer: from, id, ...place });
      }
      const about = { groupName: view.name, ...noticeFields(row) };
      await tell(tx, effects, { kind: 'message', chat, from, ...about });
      return;
    }
    case 'receipt':
    case 'read':
      for (const id of content.ids) {
        if (id.startsWith(`${context.us}:`)) {
          await receiveDelivery(tx, chat, id, from, sentAt, content.type);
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

async function hold(tx: WriteTransaction, message: Omit<HeldMessage, 'seq'>): Promise<void> {
  const held = tx.objectStore('held');
  if ((await held.index('byGroup').count(message.group)) >= MAX_HELD) return;
  await held.add(message as HeldMessage);
}

/** What the user did in a group on another device. */
async function applyOwnInGroup(
  tx: WriteTransaction,
  context: Context,
  view: GroupView,
  group: string,
  { sentAt, content }: Pick<GroupMessage, 'sentAt' | 'content'>,
  effects: Effects,
): Promise<void> {
  const { us } = context;
  const chat = groupChat(group);
  effects.chats.add(chat);
  switch (content.type) {
    case 'text':
    case 'file': {
      if (content.id === undefined) return;
      const others = [...view.members].filter(([name, { hasJoined }]) => hasJoined && name !== us);
      const deliveries = Object.fromEntries(others.map(([name]) => [name, 'sent' as const]));
      const row = {
        ...fieldsOf(content),
        peer: chat,
        id: `${us}:${content.id}`,
        from: us,
        status: slowest(deliveries),
        deliveries,
        sentAt,
        problem: null,
      };
      await addIncoming(tx, row, us);
      return;
    }
    case 'edit':
    case 'delete':
    case 'reaction':
    case 'pin':
      await receiveChange(tx, context, chat, { peer: us, sentAt }, content);
  }
}

async function askForLog(
  tx: WriteTransaction,
  { us, asked, isPassed }: Context,
  { peer, device }: Pick<ReceivedMessage, 'peer' | 'device'>,
  group: string,
  about: string,
): Promise<void> {
  if (isPassed) return;
  const key = `asked/${peer}/${group}/${about}`;
  if (asked.has(key)) return;
  asked.set(key, Date.now());
  const content = { type: 'group-sync', group } as const;
  if (peer === us) await queueSent(tx, us, groupChat(group), content);
  else await queue(tx, peer, content, device === undefined ? {} : { device });
}

async function answerSync(
  tx: WriteTransaction,
  { us, asked, isPassed }: Context,
  { peer, device }: Pick<ReceivedMessage, 'peer' | 'device'>,
  group: string,
): Promise<void> {
  if (isPassed) return;
  const stored = await tx.objectStore('groups').get(group);
  if (stored?.restoredFrom) return;
  const member = stored && viewGroup(group, stored.changes)?.members.get(peer);
  const key = `answered/${peer}/${device ?? ''}/${group}`;
  if (!member || Date.now() - (asked.get(key) ?? 0) < ANSWER_AGAIN_MS) return;
  asked.set(key, Date.now());
  await queueLog(tx, us, peer, group, stored.changes, {
    ...(peer === us ? {} : { expects: memberKeys(member) }),
    ...(device === undefined ? {} : { device }),
  });
}

async function receiveLog(
  tx: WriteTransaction,
  context: Context,
  { peer, device, changes = [] }: ReceivedMessage,
  group: string,
  effects: Effects,
): Promise<void> {
  const old = await tx.objectStore('groups').get(group);
  if (!old && peer !== context.us) {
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
  const source = { peer, ...(device === undefined ? {} : { device }) };
  if (hasGap) {
    await askForLog(tx, context, source, group, String(merged.length));
    return;
  }
  const hashes = new Set(merged.map(({ hash }) => hash));
  const held = tx.objectStore('held');
  for (const { seq, from, ...rest } of await held.index('byGroup').getAll(group)) {
    const { content } = rest;
    if (!content.in) continue;
    const isKnown = hashes.has(content.in.head);
    // The sender told us everything they know, and it still does not fit.
    if (isKnown || from === peer) await held.delete(seq);
    if (isKnown) {
      await applyInGroup(tx, context, { from, ...rest, in: content.in }, effects);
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
  // One of our devices is enough.
  if ((await tx.objectStore('account').get('account'))?.linkedTo) return;
  const { expiresIn, at } = timer;
  for (const [peer, { hasJoined, ...member }] of after.members) {
    if (!hasJoined || peer === us || before?.members.get(peer)?.hasJoined) continue;
    const context = { group, head: after.head };
    const options = { expects: memberKeys(member) };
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
