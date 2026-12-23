/**
 * Everything this device remembers, in IndexedDB. Private keys are stored as non-extractable
 * CryptoKey objects: the browser saves them, but no script can read their bytes.
 */
import type {
  Bytes,
  Handshake,
  OwnIdentity,
  PrekeyBundle,
  PublicIdentity,
  RatchetState,
} from '@e2ee-chat/crypto';
import {
  type DBSchema,
  type IDBPDatabase,
  type IDBPObjectStore,
  type IDBPTransaction,
  type StoreNames,
  deleteDB,
  openDB,
} from 'idb';
import type { Content } from './content.ts';
import { equalBytes } from './encoding.ts';
import { IdentityChangedError, TakenOverError } from './errors.ts';

const ACCOUNT_KEY = 'account';

export interface Account extends OwnIdentity {
  signingPrivateKey: CryptoKey;
  signedPrekey: PrekeyBundle['signedPrekey'] & { privateKey: CryptoKey };
  nextPrekeyId: number;
  /** False until the server has confirmed the registration. */
  isRegistered: boolean;
}

export interface OneTimePrekey {
  keyId: number;
  publicKey: Bytes;
  privateKey: CryptoKey;
}

export type NewPrekey = Omit<OneTimePrekey, 'keyId'>;

/** The identity we first saw for a user. It must never change without the user knowing. */
interface Contact {
  username: string;
  identity: PublicIdentity;
  /** The user has compared the safety number for this identity. */
  isVerified?: boolean;
  /** Different keys that we have seen since. Nothing is sent until the user accepts them. */
  newIdentity?: PublicIdentity;
}

export interface Session {
  peer: string;
  /** Hex, so that sessions sort the same way on both devices. */
  id: string;
  /** Changes with every message. Always saved together with the message that changed it. */
  ratchet: RatchetState;
  /** Included in every message until the peer has shown that they have the session. */
  handshake: Handshake | null;
}

/** Why a message failed. The page turns this into an explanation. */
export type Problem = 'identity_changed' | 'invalid_keys' | 'unknown_user' | 'unreadable';

export type MessageStatus =
  /** Ours, and not yet confirmed by the server. It is sent again after reconnecting. */
  | 'sending'
  /** Ours, and waiting on the server. */
  | 'sent'
  /** Ours, and saved on the other user's device. */
  | 'delivered'
  /** Ours, and will not be sent. */
  | 'failed'
  | 'received'
  /** Arrived and was genuine, but this version of the app does not know what it is. */
  | 'unsupported'
  /** Arrived, but could not be decrypted. */
  | 'unreadable';

const INCOMING: MessageStatus[] = ['received', 'unsupported', 'unreadable'];
export const isIncoming = ({ status }: { status: MessageStatus }) => INCOMING.includes(status);

export interface ChatMessage {
  /** The order on this device. */
  seq: number;
  peer: string;
  /** The message ID from the encrypted header, in hex. Null until our message is encrypted. */
  id: string | null;
  status: MessageStatus;
  text: string;
  sentAt: number;
  problem: Problem | null;
}

/** Something to send. It stays here until the server confirms it. */
export interface OutboxEntry {
  seq: number;
  peer: string;
  content: Content;
  /**
   * The encrypted message. It is saved so that sending again repeats exactly the same message,
   * with the same ID, and the recipient can recognise it.
   */
  payload: Bytes | null;
  /** The chat message this belongs to. Null for receipts. */
  messageSeq: number | null;
}

export interface Conversation {
  peer: string;
  unread: number;
  /** Position of the newest message. */
  lastSeq: number;
}

export interface ConversationSummary extends Conversation {
  lastMessage: ChatMessage;
}

/** A decrypted message, ready to be saved. */
export interface ReceivedMessage {
  peer: string;
  id: string;
  sentAt: number;
  content: Content;
}

interface Schema extends DBSchema {
  account: { key: string; value: Account };
  oneTimePrekeys: { key: number; value: OneTimePrekey };
  contacts: { key: string; value: Contact };
  sessions: { key: [string, string]; value: Session; indexes: { byPeer: string } };
  messages: {
    key: number;
    value: ChatMessage;
    indexes: { byPeer: [string, number]; byId: [string, string] };
  };
  conversations: { key: string; value: Conversation };
  outbox: { key: number; value: OutboxEntry };
  /** Received messages that we have not yet told the sender about. */
  receipts: { key: [string, string]; value: { peer: string; id: string } };
  /**
   * Receipts that others sent us, and messages the user deleted. Other messages are recognised by
   * their ID in `messages`.
   */
  handledReceipts: { key: [string, string]; value: { peer: string; id: string } };
  /** The one KeyStore that may write. */
  owner: { key: string; value: string };
}

const STORES = [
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
] as const;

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
];

type WriteTransaction = IDBPTransaction<Schema, typeof STORES, 'readwrite'>;

const OWNER_KEY = 'owner';
const RECEIPTS_PER_MESSAGE = 200;
const databaseName = (username: string) => `e2ee-chat:${username}`;
/** Waits until data is really on disk. The server deletes its copy after we confirm. */
const DURABLE = { durability: 'strict' } as const;

export class KeyStore {
  readonly #db: IDBPDatabase<Schema>;
  readonly #ownerId = crypto.randomUUID();
  #isReplaced = false;

  private constructor(db: IDBPDatabase<Schema>) {
    this.#db = db;
  }

  /** Opens a user's data and takes it over from any other KeyStore that has it open. */
  static async open(username: string): Promise<KeyStore> {
    const db = await openDB<Schema>(databaseName(username), UPGRADES.length, {
      upgrade(db, oldVersion, _newVersion, tx) {
        const run = async () => {
          for (const step of UPGRADES.slice(oldVersion)) await step(db, tx);
        };
        run().catch(() => {
          // All or nothing. A failed request has already undone everything by itself.
          if (!tx.error) tx.abort();
        });
      },
      // A tab with a newer version, or one that deletes the account, waits for us to let go.
      blocking() {
        store.#makeWay();
      },
    });
    const store = new KeyStore(db);
    await db.put('owner', store.#ownerId, OWNER_KEY);
    return store;
  }

  /** Deletes everything stored for a user on this device, including their private keys. */
  static async delete(username: string): Promise<void> {
    await deleteDB(databaseName(username));
  }

  close(): void {
    this.#db.close();
  }

  #makeWay(): void {
    this.#isReplaced = true;
    this.#db.close();
  }

  async account(): Promise<Account | undefined> {
    return this.#db.get('account', ACCOUNT_KEY);
  }

  async createAccount(account: Account): Promise<void> {
    const tx = await this.#write();
    await tx.objectStore('account').add(account, ACCOUNT_KEY);
    await tx.done;
  }

  async markRegistered(): Promise<void> {
    const tx = await this.#write();
    const accounts = tx.objectStore('account');
    const account = await accounts.get(ACCOUNT_KEY);
    if (account) await accounts.put({ ...account, isRegistered: true }, ACCOUNT_KEY);
    await tx.done;
  }

  async clear(): Promise<void> {
    const tx = await this.#write();
    await tx.objectStore('account').clear();
    await tx.objectStore('oneTimePrekeys').clear();
    await tx.done;
  }

  async oneTimePrekeys(): Promise<OneTimePrekey[]> {
    return this.#db.getAll('oneTimePrekeys');
  }

  /** Saves new one-time prekeys, giving each an ID that has never been used. */
  async addPrekeys(prekeys: NewPrekey[]): Promise<OneTimePrekey[]> {
    const tx = await this.#write();
    const account = await tx.objectStore('account').get(ACCOUNT_KEY);
    if (!account) throw new Error('There is no account on this device');
    const firstId = account.nextPrekeyId;
    const numbered = prekeys.map((prekey, index) => ({ ...prekey, keyId: firstId + index }));
    for (const prekey of numbered) await tx.objectStore('oneTimePrekeys').add(prekey);
    const nextPrekeyId = firstId + prekeys.length;
    await tx.objectStore('account').put({ ...account, nextPrekeyId }, ACCOUNT_KEY);
    await tx.done;
    return numbered;
  }

  async contact(username: string): Promise<Contact | undefined> {
    return this.#db.get('contacts', username);
  }

  async markVerified(username: string, isVerified: boolean): Promise<void> {
    const tx = await this.#write();
    const contact = await tx.objectStore('contacts').get(username);
    if (contact && !contact.newIdentity) {
      await tx.objectStore('contacts').put({ ...contact, isVerified });
    }
    await tx.done;
  }

  /**
   * Remembers that a user's keys changed, which removes the verified mark and blocks sending. The
   * first new keys stay until the user decides, so they cannot change while being compared.
   *
   * Waiting messages fail in the same transaction. They were written for the old keys, so they must
   * not be sent when the user accepts the new ones.
   */
  async blockChangedIdentity(username: string, newIdentity: PublicIdentity): Promise<void> {
    const tx = await this.#write();
    const contact = await tx.objectStore('contacts').get(username);
    if (contact && !contact.newIdentity) {
      const { identity } = contact;
      const blocked = { username, identity, newIdentity: publicPart(newIdentity) };
      await tx.objectStore('contacts').put(blocked);
      for (const entry of await tx.objectStore('outbox').getAll()) {
        if (entry.peer === username) await failEntry(tx, entry, 'identity_changed');
      }
    }
    await tx.done;
  }

  /** Trusts the new keys from now on. Sessions with the old ones end. */
  async acceptNewIdentity(username: string): Promise<void> {
    const tx = await this.#write();
    const contact = await tx.objectStore('contacts').get(username);
    if (contact?.newIdentity) {
      await tx.objectStore('contacts').put({ username, identity: contact.newIdentity });
      const sessions = tx.objectStore('sessions');
      for (const key of await sessions.index('byPeer').getAllKeys(username)) {
        await sessions.delete(key);
      }
    }
    await tx.done;
  }

  /**
   * The session to send with. If both users started one at the same moment there are two, and
   * both devices pick the one with the lowest ID. See docs/PROTOCOL.md.
   */
  async sendingSession(peer: string): Promise<Session | undefined> {
    return this.#db.getFromIndex('sessions', 'byPeer', peer);
  }

  /** How many messages from a user were skipped, because later ones arrived without them. */
  async missingMessages(peer: string): Promise<number> {
    const sessions = await this.#db.getAllFromIndex('sessions', 'byPeer', peer);
    return sessions.reduce((total, { ratchet }) => total + ratchet.skippedKeys.length, 0);
  }

  /**
   * Whether this message was already decrypted and saved. Its key is gone then, so this has to be
   * known before trying to decrypt it again.
   */
  async isHandled(peer: string, id: string): Promise<boolean> {
    const tx = this.#db.transaction(['messages', 'handledReceipts']);
    const keys = await Promise.all([
      tx.objectStore('messages').index('byId').getKey([peer, id]),
      tx.objectStore('handledReceipts').getKey([peer, id]),
    ]);
    await tx.done;
    return keys.some((key) => key !== undefined);
  }

  /** Reads what is needed to decrypt a message, all from the same moment. */
  async findKeys(peer: string, sessionId: string, oneTimePrekeyId: number | null) {
    const tx = this.#db.transaction(['sessions', 'contacts', 'oneTimePrekeys']);
    const [session, contact, oneTimePrekey] = await Promise.all([
      tx.objectStore('sessions').get([peer, sessionId]),
      tx.objectStore('contacts').get(peer),
      oneTimePrekeyId === null ? undefined : tx.objectStore('oneTimePrekeys').get(oneTimePrekeyId),
    ]);
    await tx.done;
    return { session, identity: contact?.identity, oneTimePrekey };
  }

  /** Saves a session we started. Throws IdentityChangedError if the peer's keys changed. */
  async saveNewSession(session: Session, identity: PublicIdentity): Promise<void> {
    const tx = await this.#write();
    const contacts = tx.objectStore('contacts');
    await rememberIdentity(contacts, session.peer, identity);
    await tx.objectStore('sessions').put(session);
    await tx.done;
  }

  /**
   * Saves a decrypted message, the session's new state and the sender's identity, and deletes the
   * one-time prekey, all or nothing.
   */
  async saveReceived(
    { peer, id, sentAt, content }: ReceivedMessage,
    session: Session,
    identity: PublicIdentity,
    usedPrekeyId: number | null,
  ): Promise<void> {
    const tx = await this.#write();
    const contacts = tx.objectStore('contacts');
    await rememberIdentity(contacts, peer, identity);
    await tx.objectStore('sessions').put(session);
    if (usedPrekeyId !== null) await tx.objectStore('oneTimePrekeys').delete(usedPrekeyId);

    if (content.type !== 'receipt') {
      const isText = content.type === 'text';
      const status = isText ? 'received' : 'unsupported';
      const text = isText ? content.text : '';
      if (await addIncoming(tx, { peer, id, status, text, sentAt, problem: null })) {
        await tx.objectStore('receipts').put({ peer, id });
      }
    } else {
      await tx.objectStore('handledReceipts').put({ peer, id });
      const messages = tx.objectStore('messages');
      for (const deliveredId of content.ids) {
        const message = await messages.index('byId').get([peer, deliveredId]);
        if (message?.status === 'sending' || message?.status === 'sent') {
          await messages.put({ ...message, status: 'delivered' });
        }
      }
    }
    await tx.done;
  }

  /** Records that a message arrived but could not be decrypted. */
  async saveUnreadable(peer: string, serverId: string, problem: Problem): Promise<void> {
    const tx = await this.#write();
    // The real ID cannot be trusted, so the server's is used, to notice repeats.
    const id = `server:${serverId}`;
    const sentAt = Date.now();
    await addIncoming(tx, { peer, id, status: 'unreadable', text: '', sentAt, problem });
    await tx.done;
  }

  /** Saves our message and puts it in the outbox. Refuses while the peer's new keys are blocked. */
  async addOutgoing(peer: string, text: string): Promise<ChatMessage> {
    const tx = await this.#write();
    const message = await addToOutbox(tx, peer, text);
    await tx.done;
    return message;
  }

  /**
   * Replaces a failed message by a new one with the same text. Returns false if there is no such
   * message. Refuses while the peer's new keys are blocked.
   */
  async replaceFailed(peer: string, seq: number): Promise<boolean> {
    const tx = await this.#write();
    const messages = tx.objectStore('messages');
    const failed = await messages.get(seq);
    const isFailed = failed?.peer === peer && failed.status === 'failed';
    if (isFailed) {
      await addToOutbox(tx, peer, failed.text);
      await messages.delete(seq);
    }
    await tx.done;
    return isFailed;
  }

  /** Deletes all messages with one user, but not their keys. */
  async deleteConversation(peer: string): Promise<void> {
    const tx = await this.#write();
    const messages = tx.objectStore('messages');
    for (const { seq, id, status } of await messages.index('byPeer').getAll(allOf(peer))) {
      // Remembered, so that it is still recognised if the server repeats it.
      if (id !== null && isIncoming({ status })) {
        await tx.objectStore('handledReceipts').put({ peer, id });
      }
      await messages.delete(seq);
    }
    for (const entry of await tx.objectStore('outbox').getAll()) {
      if (entry.peer === peer && entry.messageSeq !== null) {
        await tx.objectStore('outbox').delete(entry.seq);
      }
    }
    await tx.objectStore('conversations').delete(peer);
    await tx.done;
  }

  /** Moves waiting receipts into the outbox, then returns everything there, oldest first. */
  async outbox(): Promise<OutboxEntry[]> {
    const tx = await this.#write();
    const receipts = await tx.objectStore('receipts').getAll();
    for (const [peer, group] of Map.groupBy(receipts, (receipt) => receipt.peer)) {
      for (let start = 0; start < group.length; start += RECEIPTS_PER_MESSAGE) {
        const ids = group.slice(start, start + RECEIPTS_PER_MESSAGE).map(({ id }) => id);
        const content: Content = { type: 'receipt', ids };
        await tx
          .objectStore('outbox')
          .add({ peer, content, payload: null, messageSeq: null } as unknown as OutboxEntry);
      }
    }
    if (receipts.length > 0) await tx.objectStore('receipts').clear();
    const entries = await tx.objectStore('outbox').getAll();
    await tx.done;
    return entries;
  }

  /** Whether an entry is still in the outbox. A key change removes entries. */
  async isWaiting({ seq }: OutboxEntry): Promise<boolean> {
    return (await this.#db.getKey('outbox', seq)) !== undefined;
  }

  /**
   * Saves the encrypted form of an outbox entry before it is sent for the first time, together
   * with the session's new state, so that a message key is never used twice.
   */
  async saveSealed(
    entry: OutboxEntry,
    payload: Bytes,
    id: string,
    session: Session,
  ): Promise<void> {
    const tx = await this.#write();
    await tx.objectStore('sessions').put(session);
    await tx.objectStore('outbox').put({ ...entry, payload });
    await updateMessage(tx, entry, (message) => ({ ...message, id }));
    await tx.done;
  }

  /** The server has the message, so it leaves the outbox. */
  async markSent(entry: OutboxEntry): Promise<void> {
    const tx = await this.#write();
    await tx.objectStore('outbox').delete(entry.seq);
    // The receipt can be faster than the server's confirmation.
    await updateMessage(tx, entry, (message) =>
      message.status === 'sending' ? { ...message, status: 'sent' } : message,
    );
    await tx.done;
  }

  /** Gives up on a message. */
  async markFailed(entry: OutboxEntry, problem: Problem): Promise<void> {
    const tx = await this.#write();
    await failEntry(tx, entry, problem);
    await tx.done;
  }

  /** All conversations, with the most recent first. */
  async conversations(): Promise<ConversationSummary[]> {
    const tx = this.#db.transaction(['conversations', 'messages']);
    const conversations = await tx.objectStore('conversations').getAll();
    const messages = await Promise.all(
      conversations.map(({ lastSeq }) => tx.objectStore('messages').get(lastSeq)),
    );
    await tx.done;
    return conversations
      .flatMap((conversation, index) => {
        const lastMessage = messages[index];
        return lastMessage ? [{ ...conversation, lastMessage }] : [];
      })
      .sort((a, b) => b.lastSeq - a.lastSeq);
  }

  /** The newest messages with one user, oldest first. */
  async messages(peer: string, limit: number): Promise<ChatMessage[]> {
    const index = this.#db.transaction('messages').store.index('byPeer');
    let first = await index.openKeyCursor(allOf(peer), 'prev');
    if (limit > 1) first = (await first?.advance(limit - 1)) ?? null;
    return index.getAll(allOf(peer, first?.primaryKey));
  }

  async markRead(peer: string): Promise<boolean> {
    const tx = await this.#write();
    const conversations = tx.objectStore('conversations');
    const conversation = await conversations.get(peer);
    const hasUnread = conversation !== undefined && conversation.unread > 0;
    if (hasUnread) await conversations.put({ ...conversation, unread: 0 });
    await tx.done;
    return hasUnread;
  }

  /**
   * Starts a change, which happens completely or not at all. Throws TakenOverError if another tab
   * has opened this account since. Two tabs using the same ratchet state would break it.
   */
  async #write(): Promise<WriteTransaction> {
    if (this.#isReplaced) throw new TakenOverError('A newer version of the app is open');
    const tx = this.#db.transaction(STORES, 'readwrite', DURABLE);
    if ((await tx.objectStore('owner').get(OWNER_KEY)) !== this.#ownerId) {
      throw new TakenOverError('This account was opened somewhere else');
    }
    return tx;
  }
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

/** The position of every message with one user. */
const allOf = (peer: string, first = 0) => IDBKeyRange.bound([peer, first], [peer, Infinity]);

/** Saves our message and puts it in the outbox. Throws while the peer's new keys are blocked. */
async function addToOutbox(tx: WriteTransaction, peer: string, text: string): Promise<ChatMessage> {
  checkNotBlocked(await tx.objectStore('contacts').get(peer));
  const message: Omit<ChatMessage, 'seq'> = {
    peer,
    id: null,
    status: 'sending',
    text,
    sentAt: Date.now(),
    problem: null,
  };
  const seq = await tx.objectStore('messages').add(message as ChatMessage);
  const conversations = tx.objectStore('conversations');
  const unread = (await conversations.get(peer))?.unread ?? 0;
  await conversations.put({ peer, unread, lastSeq: seq });
  const content: Content = { type: 'text', text };
  await tx
    .objectStore('outbox')
    .add({ peer, content, payload: null, messageSeq: seq } as unknown as OutboxEntry);
  return { ...message, seq };
}

/** Adds a message from someone else. Returns false if it is already there. */
async function addIncoming(
  tx: WriteTransaction,
  message: Omit<ChatMessage, 'seq'>,
): Promise<boolean> {
  const { peer, id } = message;
  const messages = tx.objectStore('messages');
  if (id === null || (await messages.index('byId').getKey([peer, id])) !== undefined) return false;
  const seq = await messages.add(message as ChatMessage);
  const conversations = tx.objectStore('conversations');
  const unread = ((await conversations.get(peer))?.unread ?? 0) + 1;
  await conversations.put({ peer, unread, lastSeq: seq });
  return true;
}

async function failEntry(
  tx: WriteTransaction,
  entry: OutboxEntry,
  problem: Problem,
): Promise<void> {
  await tx.objectStore('outbox').delete(entry.seq);
  await updateMessage(tx, entry, (message) => ({ ...message, status: 'failed', problem }));
}

async function updateMessage(
  tx: WriteTransaction,
  { messageSeq }: OutboxEntry,
  change: (message: ChatMessage) => ChatMessage,
): Promise<void> {
  if (messageSeq === null) return;
  const message = await tx.objectStore('messages').get(messageSeq);
  if (message) await tx.objectStore('messages').put(change(message));
}

/** Saves a user's identity on first use, and after that only checks it. */
async function rememberIdentity(
  contacts: IDBPObjectStore<Schema, typeof STORES, 'contacts', 'readwrite'>,
  username: string,
  identity: PublicIdentity,
): Promise<void> {
  const contact = await contacts.get(username);
  checkIdentity(username, contact?.identity, identity);
  if (!contact) await contacts.put({ username, identity: publicPart(identity) });
}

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

function publicPart({ identityKey, signingKey }: PublicIdentity): PublicIdentity {
  return { identityKey, signingKey };
}
