/**
 * Everything this device remembers, in IndexedDB. Private keys are stored as non-extractable
 * CryptoKey objects: the browser saves them, but no script can read their bytes.
 */
import type { Bytes, PublicIdentity } from '@e2ee-chat/crypto';
import { type IDBPDatabase, deleteDB, openDB } from 'idb';
import { BACKUP_STORES, type Backup, collectBackup, restoreBackup } from './backup.ts';
import type { FileReference, MessageChange } from './content.ts';
import { toHex } from './encoding.ts';
import { IdentityChangedError, SendError, TakenOverError } from './errors.ts';
import { type Change, type GroupView, outranks, viewGroup } from './groups.ts';
import {
  type Context,
  type Effects,
  addIncoming,
  applyIncoming,
  noticeStranger,
} from './incoming.ts';
import {
  addEvent,
  addMessage,
  allOf,
  applyTimer,
  audienceOf,
  authorOf,
  changeMessage,
  checkIdentity,
  contentOf,
  deleteRow,
  fieldsOf,
  mayManage,
  mergeGroup,
  personOf,
  putMessage,
  queue,
  queueLog,
  reachOut,
  removeMessage,
  setDelivery,
  slowest,
  startTimer,
} from './records.ts';
import { endSessions, forgetOldKeys, missingIn, saveSession } from './lifecycle.ts';
import {
  type Account,
  type ChatMessage,
  type Contact,
  type Conversation,
  type ConversationSummary,
  DEFAULT_SETTINGS,
  type GroupInfo,
  type NewPrekey,
  type OneTimePrekey,
  type OutboxEntry,
  type OwnPrekey,
  type Person,
  type Problem,
  type Quote,
  type ReceivedMessage,
  STORES,
  type Schema,
  type Session,
  type Settings,
  type ShownMessage,
  type SecurityEvent,
  type SecurityEventKind,
  type Store,
  type StoreName,
  type StoredGroup,
  UPGRADES,
  type WriteTransaction,
  groupChat,
  groupIdOf,
  isImportant,
  isIncoming,
} from './schema.ts';
import { NO_LIMIT } from './sealed.ts';
import { Vault } from './vault.ts';

export * from './schema.ts';

const ACCOUNT_KEY = 'account';
const OWNER_KEY = 'owner';
const SETTINGS_KEY = 'settings';
const RECEIPTS_PER_MESSAGE = 200;
const MAX_RESULTS = 50;
const MAX_EVENTS = 500;
const UNCONFIRMED_AMONG = 200;
const SEARCH_STEP = 500;
const databaseName = (username: string) => `e2ee-chat:${username}`;

export class KeyStore {
  readonly #db: IDBPDatabase<Schema>;
  readonly #ownerId: string;
  readonly #vault: Vault;
  readonly #context: Context;
  /** Changes are only ever added, so their number tells whether a view is still right. */
  readonly #views = new Map<string, { count: number; view: GroupView | undefined }>();
  #isReplaced = false;

  private constructor(db: IDBPDatabase<Schema>, username: string, ownerId: string, vault: Vault) {
    this.#db = db;
    this.#ownerId = ownerId;
    this.#vault = vault;
    this.#context = { us: username, asked: new Map() };
  }

  /** Opens a user's data and takes it over from any other KeyStore that has it open. */
  static async open(username: string): Promise<KeyStore> {
    let store: KeyStore | undefined = undefined;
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
        if (store) store.#makeWay();
        else db.close();
      },
    });
    const ownerId = crypto.randomUUID();
    await db.put('owner', ownerId, OWNER_KEY);
    const vault = await Vault.load(db, (tx) => checkOwner(tx, ownerId));
    store = new KeyStore(db, username, ownerId, vault);
    return store;
  }

  /** The passphrase, and the encryption that depends on it. */
  get vault(): Pick<
    Vault,
    'exists' | 'isLocked' | 'enable' | 'disable' | 'unlock' | 'change' | 'confirm'
  > {
    return this.#vault;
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

  /**
   * Replaces our signed prekey. The old one is kept for messages that are on their way. This has
   * to be saved before the new one is uploaded, so the server never offers a key we do not have.
   */
  async replaceSignedPrekey(signedPrekey: OwnPrekey): Promise<void> {
    const tx = await this.#write();
    const accounts = tx.objectStore('account');
    const account = await accounts.get(ACCOUNT_KEY);
    if (account && account.signedPrekey.keyId < signedPrekey.keyId) {
      const retired = { ...account.signedPrekey, retiredAt: Date.now() };
      const previousPrekeys = [retired, ...account.previousPrekeys];
      await accounts.put({ ...account, signedPrekey, previousPrekeys }, ACCOUNT_KEY);
    }
    await tx.done;
  }

  async forgetOldKeys(): Promise<void> {
    const tx = await this.#write();
    await forgetOldKeys(tx);
    await tx.done;
  }

  /** How many keys this device holds, for the page that explains them. */
  async countKeys(): Promise<{ oneTimePrekeys: number; sessions: number; skippedKeys: number }> {
    const tx = this.#read('oneTimePrekeys', 'sessions');
    const [oneTimePrekeys, sessions] = await Promise.all([
      tx.objectStore('oneTimePrekeys').count(),
      tx.objectStore('sessions').getAll(),
    ]);
    const skippedKeys = sessions.reduce((n, { ratchet }) => n + ratchet.skippedKeys.length, 0);
    return { oneTimePrekeys, sessions: sessions.length, skippedKeys };
  }

  async contacts(): Promise<Contact[]> {
    return this.#read('contacts').objectStore('contacts').getAll();
  }

  /** Records a login of our own, or one that the user now knows about. False if already known. */
  async rememberLogin(id: string): Promise<boolean> {
    const tx = await this.#write();
    const logins = tx.objectStore('logins');
    const isNew = (await logins.getKey(id)) === undefined;
    if (isNew) await logins.put({ id });
    await tx.done;
    return isNew;
  }

  /** Forgets logins that have ended. */
  async forgetLogins(open: Set<string>): Promise<void> {
    const tx = await this.#write();
    const logins = tx.objectStore('logins');
    for (const id of await logins.getAllKeys()) if (!open.has(id)) await logins.delete(id);
    await tx.done;
  }

  /**
   * Writes a security event down. Returns null if the user has not even seen the last one of this
   * kind about the same contact, so that an attacker cannot fill the list with repeats.
   */
  async addSecurityEvent(
    kind: SecurityEventKind,
    { user, count }: { user?: string; count?: number } = {},
  ): Promise<SecurityEvent | null> {
    const tx = await this.#write();
    const events = tx.objectStore('events');
    const all = await events.getAll();
    if (all.some((event) => !event.isSeen && event.kind === kind && event.user === user)) {
      await tx.done;
      return null;
    }
    const event = {
      at: Date.now(),
      kind,
      ...(user === undefined ? {} : { user }),
      ...(count === undefined ? {} : { count }),
      isSeen: !isImportant({ kind }),
    };
    const seq = await events.add(event as SecurityEvent);
    // Everyday events go first, so that nobody can push out a warning by causing many of them.
    const lastBackup = all.findLast((old) => old.kind === 'backup-made');
    const everyday = all.filter((old) => !isImportant(old) && old !== lastBackup);
    const extra = Math.max(0, all.length + 1 - MAX_EVENTS);
    for (const old of [...everyday, ...all.filter(isImportant)].slice(0, extra)) {
      await events.delete(old.seq);
    }
    await tx.done;
    return { ...event, seq };
  }

  /** Newest first. */
  async securityEvents(): Promise<SecurityEvent[]> {
    return (await this.#read('events').objectStore('events').getAll()).reverse();
  }

  async markEventsSeen(): Promise<boolean> {
    const tx = await this.#write();
    const events = tx.objectStore('events');
    const unseen = (await events.getAll()).filter(({ isSeen }) => !isSeen);
    for (const event of unseen) await events.put({ ...event, isSeen: true });
    await tx.done;
    return unseen.length > 0;
  }

  async exportBackup(): Promise<string> {
    const tx = this.#read('account', ...BACKUP_STORES);
    const backup = await collectBackup(tx, this.#context.us);
    await tx.done;
    return backup;
  }

  /** Adds the chats of a backup that are not here. All of them or, if anything is wrong, none. */
  async importBackup(backup: Backup): Promise<{ chats: number; messages: number }> {
    const tx = await this.#write();
    const added = await restoreBackup(tx, this.#context.us, backup);
    await tx.done;
    return added;
  }

  async contact(username: string): Promise<Contact | undefined> {
    return this.#read('contacts').objectStore('contacts').get(username);
  }

  /** Returns false if nothing was saved, because the keys have changed in the meantime. */
  async markVerified(username: string, isVerified: boolean): Promise<boolean> {
    const tx = await this.#write();
    const contact = await tx.objectStore('contacts').get(username);
    const canChange = contact !== undefined && !contact.newIdentity;
    if (canChange) {
      const { verifiedAt: _, ...rest } = contact;
      const change = isVerified ? { isVerified, verifiedAt: Date.now() } : { isVerified };
      await tx.objectStore('contacts').put({ ...rest, ...change });
    }
    await tx.done;
    return canChange;
  }

  /**
   * Remembers that a user's keys changed, which removes the verified mark and blocks sending. The
   * first new keys stay until the user decides, so they cannot change while being compared.
   *
   * Waiting messages fail in the same transaction. They were written for the old keys, so they must
   * not be sent when the user accepts the new ones. Returns false if this was known already.
   */
  async blockChangedIdentity(username: string, newIdentity: PublicIdentity): Promise<boolean> {
    const tx = await this.#write();
    const contact = await tx.objectStore('contacts').get(username);
    const isNew = contact !== undefined && !contact.newIdentity;
    if (isNew) {
      const { identity, isVerified: wasVerified = false } = contact;
      const blocked = { username, identity, wasVerified, newIdentity: publicPart(newIdentity) };
      await tx.objectStore('contacts').put(blocked);
      for (const entry of await tx.objectStore('outbox').getAll()) {
        if (entry.peer === username) await failEntry(tx, entry, 'identity_changed');
      }
      await failUploads(tx, username, 'identity_changed');
    }
    await tx.done;
    return isNew;
  }

  /** Trusts the new keys from now on. Sessions with the old ones end. */
  async acceptNewIdentity(username: string): Promise<void> {
    const tx = await this.#write();
    const contact = await tx.objectStore('contacts').get(username);
    if (contact?.newIdentity) {
      await tx.objectStore('contacts').put({ username, identity: contact.newIdentity });
      await endSessions(tx, await tx.objectStore('sessions').index('byPeer').getAll(username));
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
    // What was refused while they were blocked would look the same, so nothing can be said.
    if ((await this.person(peer))?.wasBlocked) return 0;
    const sessions = await this.#db.getAllFromIndex('sessions', 'byPeer', peer);
    return sessions.reduce((total, session) => total + missingIn(session), 0);
  }

  /**
   * How many of our messages the other device never confirmed, although it confirmed later ones.
   * Only among the newest, because this is asked often.
   */
  async unconfirmedMessages(peer: string): Promise<number> {
    const tx = this.#read('messages');
    const messages = await this.#newest(tx, peer, UNCONFIRMED_AMONG);
    const newest = messages.map(({ status }) => status);
    const lastConfirmed = newest.findLastIndex((one) => one === 'delivered' || one === 'read');
    return newest.slice(0, Math.max(0, lastConfirmed)).filter((one) => one === 'sent').length;
  }

  /**
   * Whether this message was already decrypted and saved. Its key is gone then, so this has to be
   * known before trying to decrypt it again.
   */
  async isHandled(peer: string, id: string): Promise<boolean> {
    const tx = this.#read('messages', 'handledReceipts');
    const keys = await Promise.all([
      tx.objectStore('messages').index('byId').getKey([peer, id]),
      tx.objectStore('handledReceipts').getKey([peer, id]),
    ]);
    await tx.done;
    return keys.some((key) => key !== undefined);
  }

  /** Reads what is needed to decrypt a message, all from the same moment. */
  async findKeys(peer: string, sessionId: string, oneTimePrekeyId: number | null) {
    const tx = this.#read('sessions', 'contacts', 'oneTimePrekeys', 'endedSessions');
    const [session, contact, oneTimePrekey, ended] = await Promise.all([
      tx.objectStore('sessions').get([peer, sessionId]),
      tx.objectStore('contacts').get(peer),
      oneTimePrekeyId === null ? undefined : tx.objectStore('oneTimePrekeys').get(oneTimePrekeyId),
      tx.objectStore('endedSessions').getKey([peer, sessionId]),
    ]);
    await tx.done;
    const hasEnded = ended !== undefined;
    return { session, identity: contact?.identity, oneTimePrekey, hasEnded };
  }

  /**
   * Saves a session we started, and the ID of the prekey if that had a date. Throws
   * IdentityChangedError if the peer's keys changed.
   */
  async saveNewSession(
    session: Session,
    identity: PublicIdentity,
    prekeyId?: number,
  ): Promise<void> {
    const tx = await this.#write();
    const contacts = tx.objectStore('contacts');
    await rememberIdentity(contacts, session.peer, identity);
    const contact = await contacts.get(session.peer);
    if (contact && prekeyId !== undefined) await contacts.put({ ...contact, prekeyId });
    await saveSession(tx, session);
    await tx.done;
  }

  /**
   * Saves a decrypted message, the session's new state and the sender's identity, and deletes the
   * one-time prekey, all or nothing.
   */
  async saveReceived(
    message: ReceivedMessage,
    session: Session,
    identity: PublicIdentity,
    usedPrekeyId: number | null,
  ): Promise<Effects> {
    const tx = await this.#write();
    await rememberIdentity(tx.objectStore('contacts'), message.peer, identity);
    await saveSession(tx, session);
    if (usedPrekeyId !== null) await tx.objectStore('oneTimePrekeys').delete(usedPrekeyId);
    const effects = await applyIncoming(tx, this.#context, message);
    await tx.done;
    return effects;
  }

  /** Records that a message arrived but could not be decrypted. */
  async saveUnreadable(peer: string, serverId: string, problem: Problem): Promise<void> {
    const tx = await this.#write();
    // The real ID cannot be trusted, so the server's is used, to notice repeats.
    const id = `server:${serverId}`;
    const sentAt = Date.now();
    const { isBlocked, relation } = await personOf(tx, peer);
    if (!isBlocked && relation !== 'declined') {
      await addIncoming(tx, { peer, id, status: 'unreadable', text: '', sentAt, problem });
      if (relation === 'none') await noticeStranger(tx, peer);
    }
    await tx.done;
  }

  /** Saves our message and puts it in the outbox. Refuses while the peer's new keys are blocked. */
  async addOutgoing(chat: string, message: NewMessage): Promise<ChatMessage> {
    const tx = await this.#write();
    const saved = await this.#addOurs(tx, chat, message);
    await tx.done;
    return saved;
  }

  async #addOurs(
    tx: WriteTransaction,
    chat: string,
    { data, ...message }: NewMessage,
  ): Promise<ChatMessage> {
    const { us } = this.#context;
    const { recipients, context } = await audienceOf(tx, us, chat);
    const expiresIn = (await tx.objectStore('timers').get(chat))?.expiresIn ?? undefined;
    const row = {
      ...fieldsOf(expiresIn === undefined ? message : { ...message, expiresIn }),
      peer: chat,
      sentAt: Date.now(),
      problem: null,
    };
    const status = context.in && recipients.length === 0 ? 'sent' : 'sending';
    const id = toHex(crypto.getRandomValues(new Uint8Array(16)));
    const inGroup = context.in ? { id: `${us}:${id}`, from: us, deliveries: {} } : { id: null };
    const saved = await addMessage(tx, { ...row, ...inGroup, status }, false);
    if (!context.in) await this.#reachOut(tx, chat);
    if (data) await tx.objectStore('files').put({ seq: saved.seq, data });
    if (!data || status === 'sent') return this.#queueMessage(tx, saved);
    // Others hear about it once the server has the file.
    await tx.objectStore('uploads').put({ seq: saved.seq });
    return saved;
  }

  /** Puts a message in the outbox, for everyone who is in the chat now. */
  async #queueMessage(tx: WriteTransaction, message: ChatMessage): Promise<ChatMessage> {
    const { recipients, context } = await audienceOf(tx, this.#context.us, message.peer);
    const content = contentOf(message);
    if (!context.in || message.id === null) {
      await queue(tx, message.peer, content, { messageSeq: message.seq });
      return message;
    }
    const id = message.id.slice(message.id.indexOf(':') + 1);
    for (const { peer, ...options } of recipients) {
      await queue(
        tx,
        peer,
        { ...content, id, ...context },
        { messageSeq: message.seq, ...options },
      );
    }
    const deliveries = Object.fromEntries(recipients.map(({ peer }) => [peer, 'sending' as const]));
    const queued = { ...message, deliveries, status: slowest(deliveries) };
    const next = queued.status === 'sent' ? await startTimer(tx, queued) : queued;
    await putMessage(tx, next);
    return next;
  }

  /** Messages whose file still has to get to the server, oldest first. */
  async uploads(): Promise<number[]> {
    return this.#read('uploads').objectStore('uploads').getAllKeys();
  }

  /** The file of a message, and what the server stores of it, if that is on this device. */
  async file(seq: number): Promise<{ file: FileReference; data: Bytes | undefined } | undefined> {
    const tx = this.#read('messages', 'files');
    const [message, stored] = await Promise.all([
      tx.objectStore('messages').get(seq),
      tx.objectStore('files').get(seq),
    ]);
    return message?.file && { file: message.file, data: stored?.data };
  }

  /** Keeps a file that was fetched, unless its message was deleted in the meantime. */
  async saveFile(seq: number, data: Bytes): Promise<void> {
    const tx = await this.#write();
    if ((await tx.objectStore('messages').get(seq))?.file) {
      await tx.objectStore('files').put({ seq, data });
    }
    await tx.done;
  }

  /**
   * The server has the file of a message, or will not take it. Returns the chat, or undefined if the
   * message was deleted in the meantime.
   */
  async finishUpload(seq: number, problem: Problem | null = null): Promise<string | undefined> {
    const tx = await this.#write();
    const isWaiting = (await tx.objectStore('uploads').getKey(seq)) !== undefined;
    const message = await tx.objectStore('messages').get(seq);
    if (isWaiting && message) {
      await tx.objectStore('uploads').delete(seq);
      const reason = problem ?? (await this.#whyNotTo(tx, message.peer));
      if (reason) await failMessage(tx, message, reason);
      else await this.#queueMessage(tx, message);
    }
    await tx.done;
    return isWaiting ? message?.peer : undefined;
  }

  /** Something may have happened to the chat while a file was uploaded. */
  async #whyNotTo(tx: WriteTransaction, chat: string): Promise<Problem | null> {
    try {
      await audienceOf(tx, this.#context.us, chat);
      return null;
    } catch (error) {
      if (error instanceof IdentityChangedError) return 'identity_changed';
      if (error instanceof SendError) return 'blocked';
      throw error;
    }
  }

  /** Tokens of files that the server should delete. */
  async removals(): Promise<string[]> {
    return this.#read('removals').objectStore('removals').getAllKeys();
  }

  async forgetRemoval(token: string): Promise<void> {
    const tx = await this.#write();
    await tx.objectStore('removals').delete(token);
    await tx.done;
  }

  /** How long messages in a chat stay, in seconds, or null if they are not deleted. */
  async timer(chat: string): Promise<number | null> {
    return (await this.#read('timers').objectStore('timers').get(chat))?.expiresIn ?? null;
  }

  /** Decides that for everyone in the chat. */
  async setTimer(chat: string, expiresIn: number | null): Promise<void> {
    const { us } = this.#context;
    const tx = await this.#write();
    const { recipients, context } = await audienceOf(tx, us, chat);
    const view = context.in && (await this.#viewIn(tx, context.in.group));
    if (view && !mayManage(view, us)) {
      throw new SendError('Only administrators can decide this in a group');
    }
    // Later than the last one, even if our clock is behind.
    const at = Math.max(Date.now(), ((await tx.objectStore('timers').get(chat))?.at ?? 0) + 1);
    await applyTimer(tx, { chat, expiresIn, at, by: us }, false);
    for (const { peer, ...options } of recipients) {
      await queue(tx, peer, { type: 'timer', expiresIn, at, ...context }, options);
    }
    if (!context.in) await this.#reachOut(tx, chat);
    await tx.done;
  }

  /**
   * Deletes the messages whose time is over. Returns the chats that changed, and when the next one
   * is due.
   */
  async deleteExpired(): Promise<{ chats: Set<string>; next: number | undefined }> {
    const chats = new Set<string>();
    if (((await this.#nextExpiry()) ?? Infinity) <= Date.now()) {
      const tx = await this.#write();
      const isOver = IDBKeyRange.upperBound(Date.now());
      const due = await tx.objectStore('disappearing').index('byTime').getAll(isOver);
      const seqs = new Set(due.map(({ seq }) => seq));
      for (const seq of seqs) {
        const message = await tx.objectStore('messages').get(seq);
        if (!message) {
          await tx.objectStore('disappearing').delete(seq);
          continue;
        }
        await this.#rememberDeleted(tx, message);
        await removeMessage(tx, message);
        chats.add(message.peer);
      }
      await this.#emptyOutbox(tx, seqs);
      await tx.done;
    }
    return { chats, next: await this.#nextExpiry() };
  }

  async #nextExpiry(): Promise<number | undefined> {
    const index = this.#read('disappearing').objectStore('disappearing').index('byTime');
    return (await index.openKeyCursor())?.key;
  }

  /** Messages that were deleted must not be sent any more. */
  async #emptyOutbox(tx: WriteTransaction, deleted: Set<number>): Promise<void> {
    const outbox = tx.objectStore('outbox');
    for (const { seq, messageSeq } of await outbox.getAll()) {
      if (messageSeq !== null && deleted.has(messageSeq)) await outbox.delete(seq);
    }
  }

  /**
   * Replaces a message that did not arrive by a new one with the same text. Returns false if there
   * is no such message. Refuses while the peer's new keys are blocked.
   */
  async replaceFailed(peer: string, seq: number): Promise<boolean> {
    const tx = await this.#write();
    const failed = await tx.objectStore('messages').get(seq);
    // In a group, a new copy would reach those who have the message already.
    const isLost = failed && failed.deliveries === undefined && isUndelivered(failed);
    const isFailed = failed?.peer === peer && (failed.status === 'failed' || isLost === true);
    if (isFailed) {
      const data = failed.file && (await tx.objectStore('files').get(seq))?.data;
      if (failed.file && !data) throw new SendError('The file is not in this browser any more');
      await this.#addOurs(tx, peer, { ...failed, ...(data ? { data } : {}) });
      await removeMessage(tx, failed);
    }
    await tx.done;
    return isFailed;
  }

  /** Changes a message here and for everyone in the chat. Returns false if that is not possible. */
  async changeForAll(
    chat: string,
    seq: number,
    make: (message: ChatMessage & { id: string }) => MessageChange,
  ): Promise<boolean> {
    const { us } = this.#context;
    const tx = await this.#write();
    const message = await tx.objectStore('messages').get(seq);
    const { recipients, context } = await audienceOf(tx, us, chat);
    // Without an ID, nobody else knows which message is meant.
    const id = message?.peer === chat && message.status !== 'failed' ? message.id : null;
    const change = message && id !== null ? make({ ...message, id }) : undefined;
    const by = { by: us, author: message ? authorOf(message, us) : '', at: Date.now() };
    const changed = message && change && changeMessage(message, change, by);
    if (changed) {
      await putMessage(tx, changed);
      if (changed.isDeleted && message.file) {
        await tx.objectStore('uploads').delete(seq);
        await tx.objectStore('removals').put({ token: message.file.token });
      }
      for (const { peer, ...options } of recipients) {
        await queue(tx, peer, { ...change, ...context }, options);
      }
    }
    await tx.done;
    return Boolean(changed);
  }

  /** Deletes one message from this device only. */
  async removeMessage(chat: string, seq: number): Promise<void> {
    const tx = await this.#write();
    const message = await tx.objectStore('messages').get(seq);
    if (message?.peer === chat) {
      await this.#rememberDeleted(tx, message);
      await removeMessage(tx, message);
      await this.#emptyOutbox(tx, new Set([seq]));
    }
    await tx.done;
  }

  /** So that it is still recognised if the server repeats it, or if a change to it arrives. */
  async #rememberDeleted(tx: WriteTransaction, message: ChatMessage): Promise<void> {
    const { peer, id } = message;
    if (id !== null) {
      await tx.objectStore('handledReceipts').put({ peer, id });
    }
  }

  /** Deletes all messages of a chat, but not the other user's keys. */
  async deleteConversation(peer: string): Promise<void> {
    const tx = await this.#write();
    const group = groupIdOf(peer);
    if (group !== undefined && (await this.#isMember(group, tx))) {
      throw new SendError('Leave the group first');
    }
    const messages = tx.objectStore('messages');
    const deleted = new Set<number>();
    for (const message of await messages.index('byPeer').getAll(allOf(peer))) {
      await this.#rememberDeleted(tx, message);
      await deleteRow(tx, message);
      deleted.add(message.seq);
    }
    await this.#emptyOutbox(tx, deleted);
    await tx.objectStore('conversations').delete(peer);
    if (group !== undefined) {
      await tx.objectStore('groups').delete(group);
      this.#views.delete(group);
    }
    await tx.done;
  }

  /** Moves waiting receipts into the outbox, then returns everything there, oldest first. */
  async outbox(): Promise<OutboxEntry[]> {
    const tx = await this.#write();
    const receipts = await tx.objectStore('receipts').getAll();
    const byChat = Map.groupBy(
      receipts,
      ({ peer, in: context }) => `${peer}/${context?.group ?? ''}`,
    );
    for (const group of byChat.values()) {
      const [{ peer, in: context } = { peer: '' }] = group;
      for (let start = 0; start < group.length; start += RECEIPTS_PER_MESSAGE) {
        const ids = group.slice(start, start + RECEIPTS_PER_MESSAGE).map(({ id }) => id);
        await queue(tx, peer, { type: 'receipt', ids, ...(context ? { in: context } : {}) });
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
    await saveSession(tx, session);
    await tx.objectStore('outbox').put({ ...entry, payload });
    // The copies of a message to a group have different IDs, so there it has its own.
    const message = await messageOf(tx, entry);
    if (message && !message.deliveries) await putMessage(tx, { ...message, id });
    await tx.done;
  }

  /** The server has the message, so it leaves the outbox. */
  async markSent(entry: OutboxEntry, serverUntil = 0): Promise<void> {
    const tx = await this.#write();
    await tx.objectStore('outbox').delete(entry.seq);
    const message = await messageOf(tx, entry);
    if (message) {
      const until = Math.max(serverUntil, message.serverUntil ?? 0);
      const started = await startTimer(tx, message);
      const kept = until > 0 ? { ...started, serverUntil: until } : started;
      await setDelivery(tx, kept, entry.peer, 'sent');
    }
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
    const tx = this.#read('conversations', 'messages', 'people', 'groups');
    const [conversations, people, groups] = await Promise.all([
      tx.objectStore('conversations').getAll(),
      tx.objectStore('people').getAll(),
      tx.objectStore('groups').getAll(),
    ]);
    const messages = await Promise.all(
      conversations.map(({ lastSeq }) => tx.objectStore('messages').get(lastSeq)),
    );
    await tx.done;
    const byName = new Map(people.map((person) => [person.username, person]));
    const byChat = new Map(groups.map((group) => [groupChat(group.id), group]));
    return conversations
      .flatMap((conversation, index) => {
        const lastMessage = messages[index];
        if (!lastMessage) return [];
        const person = byName.get(conversation.peer);
        const stored = byChat.get(conversation.peer);
        const group = stored && this.#describe(stored);
        return [
          {
            ...conversation,
            lastMessage: markUndelivered(lastMessage),
            ...(person ? { person } : {}),
            ...(group ? { group } : {}),
          },
        ];
      })
      .sort((a, b) => b.lastSeq - a.lastSeq);
  }

  /** The newest messages of a chat, oldest first. */
  async messages(peer: string, limit: number): Promise<ShownMessage[]> {
    const tx = this.#read('messages');
    const now = Date.now();
    const messages = (await this.#newest(tx, peer, limit)).filter(
      ({ disappearsAt = Infinity }) => disappearsAt > now,
    );
    return Promise.all(messages.map((message) => this.#withQuote(tx, message)));
  }

  async #newest(tx: WriteTransaction, peer: string, limit: number): Promise<ChatMessage[]> {
    const index = tx.objectStore('messages').index('byPeer');
    let first = await index.openKeyCursor(allOf(peer), 'prev');
    if (limit > 1) first = (await first?.advance(limit - 1)) ?? null;
    return index.getAll(allOf(peer, first?.primaryKey));
  }

  async #withQuote(tx: WriteTransaction, stored: ChatMessage): Promise<ShownMessage> {
    const message = markUndelivered(stored);
    if (message.replyTo === undefined) return message;
    const byId = tx.objectStore('messages').index('byId');
    const answered = await byId.get([message.peer, message.replyTo]);
    const quote: Quote | null = answered
      ? {
          seq: answered.seq,
          author: authorOf(answered, this.#context.us),
          text: answered.text,
          isDeleted: answered.isDeleted ?? false,
          ...(answered.file ? { file: { kind: answered.file.kind } } : {}),
        }
      : null;
    return { ...message, quote };
  }

  async pinned(chat: string): Promise<ChatMessage[]> {
    const index = this.#read('messages').objectStore('messages').index('byPeer');
    const isPinned = (message: Partial<ChatMessage>) => message.isPinned === true;
    return (await index.getAll(allOf(chat), NO_LIMIT, isPinned)).filter(isPinned);
  }

  /** How many messages have to be loaded to show this one. */
  async distanceTo(chat: string, seq: number): Promise<number> {
    return this.#db.countFromIndex('messages', 'byPeer', allOf(chat, seq));
  }

  /** Messages that contain a text, newest first. Nothing leaves this device. */
  async search(query: string): Promise<ChatMessage[]> {
    const wanted = query.toLowerCase();
    const found: ChatMessage[] = [];
    const newest = await this.#db.transaction('messages').store.openKeyCursor(null, 'prev');
    let end = newest?.key ?? 0;
    // In parts, so that the memory never holds the whole history.
    while (end > 0 && found.length < MAX_RESULTS) {
      const range = IDBKeyRange.bound(end - SEARCH_STEP, end, true);
      const part = await this.#read('messages').objectStore('messages').getAll(range);
      found.push(...part.reverse().filter(({ text }) => text.toLowerCase().includes(wanted)));
      end -= SEARCH_STEP;
    }
    return found.slice(0, MAX_RESULTS);
  }

  /** Marks a chat as read, and tells the authors if the user allows it. */
  async markRead(peer: string): Promise<boolean> {
    const tx = await this.#write();
    const conversations = tx.objectStore('conversations');
    const conversation = await conversations.get(peer);
    const hasUnread = conversation !== undefined && conversation.unread > 0;
    if (hasUnread) {
      const { firstUnread, ...rest } = conversation;
      await conversations.put({ ...rest, unread: 0 });
      const first = firstUnread ?? conversation.lastSeq;
      await this.#queueRead(tx, peer, first);
      await this.#startTimers(tx, peer, first);
    }
    await tx.done;
    return hasUnread;
  }

  /** Messages from others stay for their time from when they are read. */
  async #startTimers(tx: WriteTransaction, chat: string, first: number): Promise<void> {
    const index = tx.objectStore('messages').index('byPeer');
    for (const message of await index.getAll(allOf(chat, first))) {
      if (!isIncoming(message) || message.expiresIn === undefined) continue;
      const started = await startTimer(tx, message);
      if (started !== message) await putMessage(tx, started);
    }
  }

  /** Accepting someone also tells them what we read before that. */
  async #reachOut(tx: WriteTransaction, username: string): Promise<void> {
    const { relation } = await personOf(tx, username);
    await reachOut(tx, username);
    if (relation !== 'incoming') return;
    const conversation = await tx.objectStore('conversations').get(username);
    if (!conversation) return;
    const { unread, firstUnread, lastSeq } = conversation;
    await this.#queueRead(tx, username, 0, unread > 0 ? (firstUnread ?? 0) : lastSeq + 1);
  }

  /** Tells the authors that we read their messages from "first" on, and before "end". */
  async #queueRead(
    tx: WriteTransaction,
    chat: string,
    first: number,
    end = Infinity,
  ): Promise<void> {
    const settings = (await tx.objectStore('settings').get(SETTINGS_KEY)) ?? DEFAULT_SETTINGS;
    if (!settings.sendsRead) return;
    const group = groupIdOf(chat);
    const view = group === undefined ? undefined : await this.#viewIn(tx, group);
    // Someone who only asked to be a contact does not learn whether we looked.
    if (group === undefined) {
      const { relation, isBlocked } = await personOf(tx, chat);
      if (isBlocked || relation === 'incoming' || relation === 'none') return;
    } else if (!view?.members.get(this.#context.us)?.hasJoined) return;

    const messages = tx.objectStore('messages');
    const received = await messages.index('byPeer').getAll(allOf(chat, first));
    const seen = received.filter(
      ({ status, id, seq }) => status === 'received' && id !== null && seq < end,
    );
    for (const [from, group_] of Map.groupBy(seen, (message) => message.from ?? chat)) {
      if (view && !view.members.has(from)) continue;
      const context = view && group !== undefined ? { in: { group, head: view.head } } : {};
      for (let start = 0; start < group_.length; start += RECEIPTS_PER_MESSAGE) {
        const ids = group_.slice(start, start + RECEIPTS_PER_MESSAGE).flatMap(({ id }) => id ?? []);
        await queue(tx, from, { type: 'read', ids, ...context });
      }
    }
  }

  async setConversation(
    peer: string,
    change: Pick<Conversation, 'isArchived' | 'mutedUntil'>,
  ): Promise<void> {
    const tx = await this.#write();
    const conversations = tx.objectStore('conversations');
    const conversation = await conversations.get(peer);
    if (conversation) await conversations.put({ ...conversation, ...change });
    await tx.done;
  }

  async settings(): Promise<Settings> {
    return {
      ...DEFAULT_SETTINGS,
      ...(await this.#read('settings').objectStore('settings').get(SETTINGS_KEY)),
    };
  }

  /** Saves settings, and tells contacts about a new name or description. */
  async changeSettings(change: Partial<Settings>): Promise<void> {
    const tx = await this.#write();
    const store = tx.objectStore('settings');
    const old = { ...DEFAULT_SETTINGS, ...(await store.get(SETTINGS_KEY)) };
    const settings = { ...old, ...change };
    await store.put(settings, SETTINGS_KEY);
    const { name, about } = settings;
    if (name !== old.name || about !== old.about) {
      for (const { username, relation, isBlocked } of await tx.objectStore('people').getAll()) {
        const isContact = relation === 'accepted' || relation === 'requested';
        if (isContact && !isBlocked) await queue(tx, username, { type: 'profile', name, about });
      }
    }
    await tx.done;
  }

  async people(): Promise<Person[]> {
    return this.#read('people').objectStore('people').getAll();
  }

  async person(username: string): Promise<Person | undefined> {
    return this.#read('people').objectStore('people').get(username);
  }

  /** Asks someone to be our contact, or agrees if they asked first. */
  async addContact(username: string): Promise<void> {
    const { us } = this.#context;
    const tx = await this.#write();
    await audienceOf(tx, us, username); // Throws if they are blocked, or their keys changed.
    const { relation } = await personOf(tx, username);
    if (relation !== 'accepted' && relation !== 'requested') {
      const isAnswer = relation === 'incoming';
      const kind = isAnswer ? 'contact-accepted' : 'contact-request';
      await addEvent(tx, username, `event:${crypto.randomUUID()}`, { kind, by: us }, false);
      await queue(tx, username, { type: 'contact', action: isAnswer ? 'accept' : 'request' });
      await this.#reachOut(tx, username);
    }
    await tx.done;
  }

  /** Turns down a request, or removes a contact. The other user is not told. */
  async setRelation(username: string, relation: 'declined' | 'none'): Promise<void> {
    const tx = await this.#write();
    await tx.objectStore('people').put({ ...(await personOf(tx, username)), relation });
    await tx.done;
  }

  /** Takes effect here at once. The server is told by the caller, now or later. */
  async setBlocked(username: string, isBlocked: boolean): Promise<void> {
    const tx = await this.#write();
    const person = await personOf(tx, username);
    await tx.objectStore('people').put({
      ...person,
      isBlocked,
      isBlockPending: true,
      wasBlocked: true,
    });
    if (isBlocked) {
      for (const entry of await tx.objectStore('outbox').getAll()) {
        if (entry.peer === username) await failEntry(tx, entry, 'blocked');
      }
      await failUploads(tx, username, 'blocked');
    }
    await tx.done;
  }

  async blockIsKnown(username: string, isBlocked: boolean): Promise<void> {
    const tx = await this.#write();
    const person = await personOf(tx, username);
    delete person.isBlockPending;
    if (person.isBlocked === isBlocked) await tx.objectStore('people').put(person);
    await tx.done;
  }

  async group(id: string): Promise<StoredGroup | undefined> {
    return this.#read('groups').objectStore('groups').get(id);
  }

  async groupInfo(id: string): Promise<GroupInfo | undefined> {
    const stored = await this.group(id);
    return stored && this.#describe(stored);
  }

  viewOf({ id, changes }: StoredGroup): GroupView | undefined {
    const cached = this.#views.get(id);
    if (cached?.count === changes.length) return cached.view;
    const view = viewGroup(id, changes);
    this.#views.set(id, { count: changes.length, view });
    return view;
  }

  async #viewIn(tx: WriteTransaction, id: string): Promise<GroupView | undefined> {
    const stored = await tx.objectStore('groups').get(id);
    return stored && !stored.restoredFrom ? this.viewOf(stored) : undefined;
  }

  async #isMember(id: string, tx: WriteTransaction): Promise<boolean> {
    return (await this.#viewIn(tx, id))?.members.has(this.#context.us) ?? false;
  }

  #describe(stored: StoredGroup): GroupInfo | undefined {
    const { restoredFrom } = stored;
    const us = restoredFrom ?? this.#context.us;
    const view = this.viewOf(stored);
    const start = view?.path.findLast(({ content: { action, by } }) =>
      action.do === 'create' ? by === us : action.do === 'invite' && action.user === us,
    );
    if (!view || !start) return undefined;
    const we = restoredFrom === undefined ? view.members.get(us) : undefined;
    return {
      chat: groupChat(stored.id),
      name: view.name,
      about: view.about,
      status: we ? (we.hasJoined ? 'joined' : 'invited') : 'out',
      isAdmin: we?.hasJoined === true && we.adminSince !== null,
      isRestored: restoredFrom !== undefined,
      invitedBy: start.content.by,
      members: Array.from(view.members, ([username, { hasJoined, adminSince }]) => ({
        username,
        hasJoined,
        isAdmin: adminSince !== null,
        canManage: we !== undefined && outranks(view.chain, us, username),
      })),
    };
  }

  /**
   * Saves our own changes to a group and sends them to everyone who was or is in it. New members get
   * the whole history, because only that proves who the others are.
   */
  async saveOwnChanges(id: string, added: Change[], settled: string[] = []): Promise<void> {
    const { us } = this.#context;
    const tx = await this.#write();
    const old = await tx.objectStore('groups').get(id);
    const all = [...(old?.changes ?? []), ...added];
    const { before, after, stored } = await mergeGroup(tx, us, id, all);
    await tx.objectStore('groups').put({ ...stored, settled: [...stored.settled, ...settled] });
    const everyone = new Map([...(before?.members ?? []), ...(after?.members ?? [])]);
    everyone.delete(us);
    for (const [peer, { identityKey, signingKey }] of everyone) {
      if ((await personOf(tx, peer)).isBlocked) continue;
      const changes = before?.members.has(peer) ? added : all;
      await queueLog(tx, peer, id, changes, { identityKey, signingKey });
    }
    await tx.done;
  }

  #read(...stores: StoreName[]): WriteTransaction {
    return this.#vault.begin(stores, 'readonly');
  }

  /**
   * Starts a change, which happens completely or not at all. Throws TakenOverError if another tab
   * has opened this account since. Two tabs using the same ratchet state would break it.
   */
  async #write(): Promise<WriteTransaction> {
    if (this.#isReplaced) throw new TakenOverError('A newer version of the app is open');
    const tx = this.#vault.begin(STORES, 'readwrite');
    await checkOwner(tx, this.#ownerId);
    return tx;
  }
}

async function checkOwner(tx: WriteTransaction, ownerId: string): Promise<void> {
  if ((await tx.objectStore('owner').get(OWNER_KEY)) !== ownerId) {
    throw new TakenOverError('This account was opened somewhere else');
  }
}

/** Saves a user's identity on first use, and after that only checks it. */
async function rememberIdentity(
  contacts: Store<'contacts'>,
  username: string,
  identity: PublicIdentity,
): Promise<void> {
  const contact = await contacts.get(username);
  checkIdentity(username, contact?.identity, identity);
  if (!contact) await contacts.put({ username, identity: publicPart(identity) });
}

function publicPart({ identityKey, signingKey }: PublicIdentity): PublicIdentity {
  return { identityKey, signingKey };
}

export interface NewMessage {
  text: string;
  /** The ID of the message it answers. */
  replyTo?: string;
  isForwarded?: true;
  file?: FileReference;
  /** The encrypted file, as the server gets it. */
  data?: Bytes;
}

/** The server deleted it before the other device confirmed that it has it. */
const isUndelivered = ({ status, serverUntil }: ChatMessage) =>
  status === 'sent' && serverUntil !== undefined && serverUntil <= Date.now();

/** Only for showing: the status stays, because a late confirmation still counts. */
const markUndelivered = (message: ChatMessage): ShownMessage =>
  isUndelivered(message) ? { ...message, isUndelivered: true } : message;

const messageOf = async (tx: WriteTransaction, { messageSeq }: OutboxEntry) =>
  messageSeq === null ? undefined : tx.objectStore('messages').get(messageSeq);

async function failEntry(
  tx: WriteTransaction,
  entry: OutboxEntry,
  problem: Problem,
): Promise<void> {
  await tx.objectStore('outbox').delete(entry.seq);
  const message = await messageOf(tx, entry);
  if (message) await setDelivery(tx, message, entry.peer, 'failed', problem);
}

/** Gives up on a message whose file is not on the server yet. */
const failMessage = (tx: WriteTransaction, message: ChatMessage, problem: Problem) =>
  putMessage(tx, { ...message, status: 'failed', problem });

/** Files that wait to be uploaded for one user were meant for the keys they had then. */
async function failUploads(tx: WriteTransaction, peer: string, problem: Problem): Promise<void> {
  const uploads = tx.objectStore('uploads');
  for (const seq of await uploads.getAllKeys()) {
    const message = await tx.objectStore('messages').get(seq);
    if (message?.peer !== peer) continue;
    await uploads.delete(seq);
    await failMessage(tx, message, problem);
  }
}
