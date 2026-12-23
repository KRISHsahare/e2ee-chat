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
import { type DBSchema, type IDBPDatabase, deleteDB, openDB } from 'idb';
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

export interface ChatMessage {
  peer: string;
  /** The message ID from the encrypted message header, in hex. */
  id: string;
  direction: 'sent' | 'received';
  text: string;
  sentAt: number;
}

interface Schema extends DBSchema {
  account: { key: string; value: Account };
  oneTimePrekeys: { key: number; value: OneTimePrekey };
  contacts: { key: string; value: Contact };
  sessions: { key: [string, string]; value: Session; indexes: { byPeer: string } };
  messages: {
    key: number;
    value: ChatMessage;
    indexes: { byPeer: string; byId: [string, string] };
  };
}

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
          const messages = db.createObjectStore('messages', { autoIncrement: true });
          messages.createIndex('byPeer', 'peer');
          messages.createIndex('byId', ['peer', 'id'], { unique: true });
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
   * prekey, all or nothing. Returns false if the message was already saved.
   */
  async saveReceived(
    message: ChatMessage,
    session: Session,
    identity: PublicIdentity,
    usedPrekeyId: number | null,
  ): Promise<boolean> {
    const tx = this.#db.transaction(
      ['contacts', 'sessions', 'oneTimePrekeys', 'messages'],
      'readwrite',
      DURABLE,
    );
    const contacts = tx.objectStore('contacts');
    checkIdentity(message.peer, (await contacts.get(message.peer))?.identity, identity);
    const messages = tx.objectStore('messages');
    const isNew = (await messages.index('byId').getKey([message.peer, message.id])) === undefined;
    if (isNew) {
      await contacts.put({ username: message.peer, identity: publicPart(identity) });
      await tx.objectStore('sessions').put(session);
      if (usedPrekeyId !== null) await tx.objectStore('oneTimePrekeys').delete(usedPrekeyId);
      await messages.add(message);
    }
    await tx.done;
    return isNew;
  }

  async saveSent(message: ChatMessage): Promise<void> {
    await this.#db.add('messages', message);
  }

  /** Messages with one user, in the order this device saved them. */
  async messages(peer: string): Promise<ChatMessage[]> {
    return this.#db.getAllFromIndex('messages', 'byPeer', peer);
  }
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
