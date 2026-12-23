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
} from '@e2ee-chat/crypto';
import { type DBSchema, type IDBPDatabase, type IDBPTransaction, deleteDB, openDB } from 'idb';
import type { Content } from './content.ts';
import { equalBytes } from './encoding.ts';
import { IdentityChangedError } from './errors.ts';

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
}

export interface Session {
  peer: string;
  /** Hex, so that sessions sort the same way on both devices. */
  id: string;
  messageKey: CryptoKey;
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
  /** Arrived, but could not be decrypted. */
  | 'unreadable';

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
}

type WriteTransaction = IDBPTransaction<
  Schema,
  (
    | 'messages'
    | 'conversations'
    | 'contacts'
    | 'sessions'
    | 'oneTimePrekeys'
    | 'receipts'
    | 'outbox'
  )[],
  'readwrite'
>;

const RECEIPTS_PER_MESSAGE = 200;
const databaseName = (username: string) => `e2ee-chat:${username}`;
/** Waits until data is really on disk. The server deletes its copy after we confirm. */
const DURABLE = { durability: 'strict' } as const;

export class KeyStore {
  readonly #db: IDBPDatabase<Schema>;

  private constructor(db: IDBPDatabase<Schema>) {
    this.#db = db;
  }

  static async open(username: string): Promise<KeyStore> {
    return new KeyStore(
      await openDB<Schema>(databaseName(username), 1, {
        upgrade(db) {
          db.createObjectStore('account');
          db.createObjectStore('oneTimePrekeys', { keyPath: 'keyId' });
          db.createObjectStore('contacts', { keyPath: 'username' });
          const sessions = db.createObjectStore('sessions', { keyPath: ['peer', 'id'] });
          sessions.createIndex('byPeer', 'peer');
          const messages = db.createObjectStore('messages', {
            keyPath: 'seq',
            autoIncrement: true,
          });
          messages.createIndex('byPeer', ['peer', 'seq']);
          messages.createIndex('byId', ['peer', 'id'], { unique: true });
          db.createObjectStore('conversations', { keyPath: 'peer' });
          db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
          db.createObjectStore('receipts', { keyPath: ['peer', 'id'] });
        },
      }),
    );
  }

  /** Deletes everything stored for a user on this device, including their private keys. */
  static async delete(username: string): Promise<void> {
    await deleteDB(databaseName(username));
  }

  close(): void {
    this.#db.close();
  }

  async account(): Promise<Account | undefined> {
    return this.#db.get('account', ACCOUNT_KEY);
  }

  async createAccount(account: Account): Promise<void> {
    await this.#db.add('account', account, ACCOUNT_KEY);
  }

  async markRegistered(): Promise<void> {
    const tx = this.#db.transaction('account', 'readwrite', DURABLE);
    const account = await tx.store.get(ACCOUNT_KEY);
    if (account) await tx.store.put({ ...account, isRegistered: true }, ACCOUNT_KEY);
    await tx.done;
  }

  async clear(): Promise<void> {
    const tx = this.#db.transaction(['account', 'oneTimePrekeys'], 'readwrite');
    await tx.objectStore('account').clear();
    await tx.objectStore('oneTimePrekeys').clear();
    await tx.done;
  }

  async oneTimePrekeys(): Promise<OneTimePrekey[]> {
    return this.#db.getAll('oneTimePrekeys');
  }

  /** Saves new one-time prekeys, giving each an ID that has never been used. */
  async addPrekeys(prekeys: NewPrekey[]): Promise<OneTimePrekey[]> {
    const tx = this.#db.transaction(['account', 'oneTimePrekeys'], 'readwrite', DURABLE);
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

  async contact(username: string): Promise<PublicIdentity | undefined> {
    return (await this.#db.get('contacts', username))?.identity;
  }

  /**
   * The session to send with. If both users started one at the same moment there are two, and
   * both devices pick the one with the lowest ID. See docs/PROTOCOL.md.
   */
  async sendingSession(peer: string): Promise<Session | undefined> {
    return this.#db.getFromIndex('sessions', 'byPeer', peer);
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
    const tx = this.#db.transaction(['contacts', 'sessions'], 'readwrite', DURABLE);
    const contacts = tx.objectStore('contacts');
    checkIdentity(session.peer, (await contacts.get(session.peer))?.identity, identity);
    await contacts.put({ username: session.peer, identity: publicPart(identity) });
    await tx.objectStore('sessions').put(session);
    await tx.done;
  }

  /**
   * Saves a decrypted message, its session and the sender's identity, and deletes the one-time
   * prekey, all or nothing. A message that was already saved changes nothing.
   */
  async saveReceived(
    { peer, id, sentAt, content }: ReceivedMessage,
    session: Session,
    identity: PublicIdentity,
    usedPrekeyId: number | null,
  ): Promise<void> {
    const tx = this.#writeAll();
    const contacts = tx.objectStore('contacts');
    checkIdentity(peer, (await contacts.get(peer))?.identity, identity);
    await contacts.put({ username: peer, identity: publicPart(identity) });
    await tx.objectStore('sessions').put(session);
    if (usedPrekeyId !== null) await tx.objectStore('oneTimePrekeys').delete(usedPrekeyId);

    if (content.type === 'text') {
      const message = { peer, id, status: 'received', text: content.text, sentAt, problem: null };
      if (await addIncoming(tx, message as Omit<ChatMessage, 'seq'>)) {
        await tx.objectStore('receipts').put({ peer, id });
      }
    } else {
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
    const tx = this.#writeAll();
    // The real ID cannot be trusted, so the server's is used, to notice repeats.
    const id = `server:${serverId}`;
    const sentAt = Date.now();
    await addIncoming(tx, { peer, id, status: 'unreadable', text: '', sentAt, problem });
    await tx.done;
  }

  /** Saves our message and puts it in the outbox. */
  async addOutgoing(peer: string, text: string): Promise<ChatMessage> {
    const tx = this.#writeAll();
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
    await tx.done;
    return { ...message, seq };
  }

  /** Moves waiting receipts into the outbox, then returns everything there, oldest first. */
  async outbox(): Promise<OutboxEntry[]> {
    const tx = this.#writeAll();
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

  /** Saves the encrypted form of an outbox entry, before it is sent for the first time. */
  async saveSealed(entry: OutboxEntry, payload: Bytes, id: string): Promise<void> {
    const tx = this.#writeAll();
    await tx.objectStore('outbox').put({ ...entry, payload });
    await updateMessage(tx, entry, (message) => ({ ...message, id }));
    await tx.done;
  }

  /** The server has the message, so it leaves the outbox. */
  async markSent(entry: OutboxEntry): Promise<void> {
    const tx = this.#writeAll();
    await tx.objectStore('outbox').delete(entry.seq);
    // The receipt can be faster than the server's confirmation.
    await updateMessage(tx, entry, (message) =>
      message.status === 'sending' ? { ...message, status: 'sent' } : message,
    );
    await tx.done;
  }

  /** Gives up on a message. */
  async markFailed(entry: OutboxEntry, problem: Problem): Promise<void> {
    const tx = this.#writeAll();
    await tx.objectStore('outbox').delete(entry.seq);
    await updateMessage(tx, entry, (message) => ({ ...message, status: 'failed', problem }));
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
    const messages: ChatMessage[] = [];
    const range = IDBKeyRange.bound([peer, 0], [peer, Infinity]);
    const index = this.#db.transaction('messages').store.index('byPeer');
    let cursor = await index.openCursor(range, 'prev');
    while (cursor && messages.length < limit) {
      messages.push(cursor.value);
      cursor = await cursor.continue();
    }
    return messages.reverse();
  }

  async markRead(peer: string): Promise<boolean> {
    const tx = this.#db.transaction('conversations', 'readwrite');
    const conversation = await tx.store.get(peer);
    const hasUnread = conversation !== undefined && conversation.unread > 0;
    if (hasUnread) await tx.store.put({ ...conversation, unread: 0 });
    await tx.done;
    return hasUnread;
  }

  #writeAll(): WriteTransaction {
    return this.#db.transaction(
      ['messages', 'conversations', 'contacts', 'sessions', 'oneTimePrekeys', 'receipts', 'outbox'],
      'readwrite',
      DURABLE,
    );
  }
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

async function updateMessage(
  tx: WriteTransaction,
  { messageSeq }: OutboxEntry,
  change: (message: ChatMessage) => ChatMessage,
): Promise<void> {
  if (messageSeq === null) return;
  const message = await tx.objectStore('messages').get(messageSeq);
  if (message) await tx.objectStore('messages').put(change(message));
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
    throw new IdentityChangedError(`The identity keys of ${username} have changed`);
  }
}

function publicPart({ identityKey, signingKey }: PublicIdentity): PublicIdentity {
  return { identityKey, signingKey };
}
