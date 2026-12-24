import {
  type AttachmentKey,
  type Bytes,
  DecryptionError,
  InvalidMessageError,
  InvalidPublicKeyError,
  InvalidSignatureError,
  type SessionReference,
  acceptHandshake,
  acceptRatchet,
  attachmentId,
  createAttachmentToken,
  createSignedIdentity,
  openAttachment,
  openBackup,
  sealAttachment,
  sealBackup,
  sealedSize,
  signPrekey,
  exportPublicKey,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  openMessage,
  readUnverifiedHeader,
  safetyNumber,
  sealMessage,
  sessionIdFor,
  sign,
  startHandshake,
  startRatchet,
} from '@e2ee-chat/crypto';
import { Api, type Login, type LoginResult } from './api.ts';
import { parseBackup } from './backup.ts';
import { Connection, type IncomingMessage } from './connection.ts';
import {
  type Content,
  type FileReference,
  type MessageChange,
  LIMITS,
  cleanLine,
  decodeContent,
  encodeContent,
  isLifetime,
} from './content.ts';
import { fromBase64, fromHex, toBase64, toHex } from './encoding.ts';
import {
  ApiError,
  ConnectionLostError,
  FileError,
  IdentityChangedError,
  MemberKeysError,
  OldPrekeyError,
  LockedError,
  RefusedError,
  ReplayError,
  SendError,
  TakenOverError,
  UnknownSessionError,
} from './errors.ts';
import {
  type Change,
  type GroupAction,
  type GroupState,
  type MemberKeys,
  makeChange,
  openChanges,
} from './groups.ts';
import {
  type Account,
  type ChatMessage,
  type ConversationSummary,
  KeyStore,
  type GroupInfo,
  type NewMessage,
  type NewPrekey,
  type Notice,
  type OneTimePrekey,
  type OutboxEntry,
  type OwnPrekey,
  type Person,
  type Problem,
  type SecurityEvent,
  type SecurityEventKind,
  type Session,
  type Settings,
  type ShownMessage,
  groupChat,
  groupIdOf,
  isImportant,
} from './key-store.ts';
import type { Effects } from './incoming.ts';
import { MAX_PREKEY_AGE_MS, RENEW_PREKEY_MS } from './lifecycle.ts';
import { RESTORED, checkIdentity, checkNotBlocked, hasKeys } from './records.ts';

/** The server accepts 32 KiB. This leaves room for the header, the IV and the tag. */
const MAX_CONTENT_BYTES = 31 * 1024;
const MAX_RECONNECT_DELAY_MS = 30_000;
const RETRY_DELAY_MS = 10_000;
/** Asking for a contact's prekeys uses one up, so this is not repeated often. */
const OLD_PREKEY_RETRY_MS = 60 * 60_000;
/** How often we look whether keys are old enough to be replaced or deleted. */
const UPKEEP_INTERVAL_MS = 60 * 60_000;
/** Enough for any backup that a browser could have made. */
const MAX_BACKUP_BYTES = 256 * 1024 * 1024;
/** How often we tell that we are writing, and how long we believe it of others. */
const TYPING_INTERVAL_MS = 3000;
const TYPING_LIFETIME_MS = 5000;
/** The same for being online. */
const ONLINE_INTERVAL_MS = 30_000;
const ONLINE_LIFETIME_MS = 70_000;
/** The longest that a timer can wait. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** Problems with the message itself. Trying again would fail in the same way. */
const PERMANENT_ERRORS = [
  DecryptionError,
  IdentityChangedError,
  InvalidMessageError,
  InvalidPublicKeyError,
  InvalidSignatureError,
  ReplayError,
  UnknownSessionError,
];

export type ConnectionStatus =
  | 'offline'
  | 'connecting'
  | 'online'
  /** The server does not accept this account. Trying again will not help. */
  | 'refused';

export interface ContactInfo {
  /** For the new keys if they changed, so the user can compare it before accepting them. */
  safetyNumber: string;
  isVerified: boolean;
  /** When the user compared it, if that was recorded. */
  verifiedAt: number | null;
  /** With new keys: whether the old ones had been compared. */
  wasVerified: boolean;
  /** The keys changed, and nothing is sent until the user accepts the new ones. */
  hasNewKeys: boolean;
  /**
   * Messages from this user that we know were sent, because later ones arrived, but that never
   * arrived or could not be read. The newest ones cannot be noticed.
   */
  missingMessages: number;
  /** Our messages that this user's device never confirmed, although it confirmed later ones. */
  unconfirmedMessages: number;
}

/** How sure the user can be about the keys of a contact. */
export interface VerificationState {
  username: string;
  state: 'verified' | 'not-verified' | 'changed';
  verifiedAt: number | null;
  /** Messages that were sent, because later ones arrived, but that never did. */
  missingMessages: number;
}

/** About our own keys. Only numbers and dates, never a key. */
export interface KeyState {
  signedPrekeyCreatedAt: number | null;
  previousPrekeys: number;
  oneTimePrekeys: number;
  oneTimePrekeysOnServer: number;
  sessions: number;
  skippedKeys: number;
  /** Whether the server gave us our own keys when we last asked. Null before that. */
  onServer: { isOurs: boolean; checkedAt: number } | null;
}

/** A file to send, and what the page found out about it. */
export interface NewFile extends Omit<FileReference, 'token' | 'secret' | 'hash' | 'size'> {
  content: Bytes;
}

export interface ChatClientOptions {
  username: string;
  /** For example "https://chat.example", without a slash at the end. */
  serverUrl: string;
  /** Called for problems that no method call reports, such as a message that cannot be read. */
  onError?: (error: Error) => void;
  /** How many one-time prekeys to keep on the server, and when to upload more. At most 100. */
  prekeys?: { full: number; low: number };
  /** The first wait before reconnecting. It doubles each time, up to 30 seconds. */
  reconnectDelayMs?: number;
  /** The wait before trying an upload again. */
  retryFilesMs?: number;
  /** Replaced in tests, because Node.js does not handle cookies. */
  fetch?: typeof fetch;
  createSocket?: (url: string) => WebSocket;
}

/**
 * One user on one device. It creates and stores keys, starts encrypted sessions, sends and
 * receives messages, and reconnects when needed. The protocol is described in docs/PROTOCOL.md.
 *
 * Opening a second one for the same user, for example in another tab, stops the first.
 */
export class ChatClient {
  readonly username: string;
  readonly #options: ChatClientOptions;
  readonly #prekeyLevels: { full: number; low: number };
  readonly #api: Api;
  readonly #store: KeyStore;
  #connection: Connection | undefined;
  /** How many one-time prekeys the server has left, as far as it told us. */
  #prekeysOnServer = 0;
  #lastTask: Promise<unknown> = Promise.resolve();
  #lastBlocks: Promise<void> = Promise.resolve();
  readonly #listeners = new Set<() => void>();
  readonly #noticeListeners = new Set<(notice: Notice) => void>();
  readonly #typing = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #lastTyping = new Map<string, number>();
  readonly #online = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #lastOnline = new Map<string, number>();
  #filesLoop: Promise<void> | undefined;
  #hasFilesWork = false;
  #filesTimer: ReturnType<typeof setTimeout> | undefined;
  /** The message whose file is being uploaded. */
  #upload: { seq: number; abort: AbortController } | undefined;
  /** Files that are being fetched, by message. Asking twice waits for the same one. */
  readonly #downloads = new Map<number, Promise<Bytes>>();
  readonly #closing = new AbortController();
  #expiryTimer: ReturnType<typeof setTimeout> | undefined;
  #revision = 0;
  readonly #revisions = new Map<string, number>();
  #status: ConnectionStatus = 'offline';
  #keysOnServer: KeyState['onServer'] = null;
  #isRunning = false;
  /** False when we have no session, or do not know. */
  #isLoggedIn = false;
  #reconnectLoop: Promise<void> = Promise.resolve();
  #retryNow: () => void = () => undefined;
  #outboxLoop: Promise<void> | undefined;
  #hasOutboxWork = false;
  #outboxTimer: ReturnType<typeof setTimeout> | undefined;
  #upkeepTimer: ReturnType<typeof setInterval> | undefined;
  /** Contacts whose prekey was too old, and when to ask again. */
  readonly #waitingForPrekey = new Map<string, number>();

  private constructor(options: ChatClientOptions, store: KeyStore) {
    this.username = options.username;
    this.#options = options;
    this.#prekeyLevels = options.prekeys ?? { full: 50, low: 10 };
    this.#api = new Api(options.serverUrl, options.fetch ?? ((...args) => fetch(...args)));
    this.#store = store;
  }

  /** Opens this user's local data. It may not have an account yet. */
  static async open(options: ChatClientOptions): Promise<ChatClient> {
    return new ChatClient(options, await KeyStore.open(options.username));
  }

  /** Whether this device already holds the user's keys. */
  async hasAccount(): Promise<boolean> {
    return (await this.#store.account())?.isRegistered ?? false;
  }

  /**
   * Creates all keys on this device, registers the public ones, and logs in.
   *
   * The keys are saved before they are sent, so a lost connection cannot leave an account on
   * the server whose private keys are gone. Calling this again continues where it stopped.
   */
  async signUp(): Promise<void> {
    const existing = await this.#store.account();
    if (existing?.isRegistered) throw new Error('This device already has an account');
    const account = existing ?? (await this.#createAccount());
    const prekeys = await this.#store.oneTimePrekeys();
    try {
      await this.#api.register(this.username, account.identity, account.signedPrekey, prekeys);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status >= 500 || error.status === 429) throw error;
      // An earlier attempt may have worked without us hearing back. Then the account is ours.
      const isOurs = existing && error.code === 'username_taken' && (await this.#canLogIn());
      if (!isOurs) {
        await this.#store.clear();
        throw error;
      }
    }
    await this.#store.markRegistered();
    await this.logIn();
  }

  /** Proves our identity to the server by signing a challenge, then tops up the prekeys. */
  async logIn(): Promise<void> {
    const login = await this.#authenticate();
    await this.#store.rememberLogin(login.sessionId);
    await this.#oneAtATime(() => this.#renewKeys(login));
    await this.#refillPrekeys();
    await this.#checkAccount();
  }

  /** Looks for signs that someone else uses our account, or took its place. Never throws. */
  async #checkAccount(): Promise<void> {
    for (const check of [() => this.#checkLogins(), () => this.#checkOwnKeys()]) {
      // Not worth losing the connection for. The next login checks again.
      await check().catch((error: unknown) => {
        this.#report(error);
      });
    }
  }

  /** Only proves who we are. Works while the app is locked. */
  async #authenticate(): Promise<LoginResult> {
    const { signingPrivateKey } = await this.#account();
    const challenge = await this.#api.requestChallenge(this.username);
    const signature = await sign(signingPrivateKey, 'loginChallenge', challenge);
    const login = await this.#api.logIn(this.username, challenge, signature);
    this.#prekeysOnServer = login.oneTimePrekeysRemaining;
    this.#isLoggedIn = true;
    return login;
  }

  /** Replaces our signed prekey when it is old, and deletes keys whose time is over. */
  async #renewKeys(login?: LoginResult): Promise<void> {
    await this.#store.forgetOldKeys();
    const { signedPrekey: current, signingPrivateKey } = await this.#account();
    let prekey: OwnPrekey = current;
    const { createdAt, keyId } = current;
    // The clock may have been wrong when it was made, so one from the future is replaced too.
    const age = createdAt === null ? Infinity : Math.abs(Date.now() - createdAt);
    if (age >= RENEW_PREKEY_MS) {
      prekey = await createSignedPrekey(signingPrivateKey, keyId + 1);
      await this.#store.replaceSignedPrekey(prekey);
      await this.#record('prekey-renewed');
    } else if (!login || login.signedPrekeyId === keyId) {
      return;
    }
    // Also repeats an upload that failed the last time.
    try {
      await this.#api.replaceSignedPrekey(prekey);
      this.#changed();
    } catch (error) {
      // Not worth losing the connection for. The next login tries again.
      if (!(error instanceof ApiError)) throw error;
      this.#report(error);
    }
  }

  /** Reports logins that are not ours. */
  async #checkLogins(): Promise<void> {
    const logins = await this.#api.logins();
    for (const { id, isCurrent } of logins) {
      if (isCurrent || !(await this.#store.rememberLogin(id))) continue;
      await this.#record('other-login');
    }
    await this.#store.forgetLogins(new Set(logins.map(({ id }) => id)));
  }

  /**
   * Compares the keys that the server gives others with ours. It knows who is asking, so this finds
   * a changed database or a careless attacker, but not a server that lies to others only.
   */
  async #checkOwnKeys(): Promise<void> {
    const { identity, signedPrekey, previousPrekeys } = await this.#account();
    // An older one of ours is not an attack. Its replacement may not have arrived yet.
    const ours = [signedPrekey, ...previousPrekeys];
    await this.#noteOwnKeys(await this.#api.offersOurKeys(this.username, identity, ours));
  }

  async #noteOwnKeys(isOurs: boolean): Promise<void> {
    this.#keysOnServer = { isOurs, checkedAt: Date.now() };
    this.#changed();
    if (!isOurs) await this.#record('own-keys-replaced');
  }

  /** Writes a security event down, and tells the user at once if it is important. */
  async #record(
    kind: SecurityEventKind,
    details: { user?: string; count?: number } = {},
  ): Promise<void> {
    const event = await this.#store.addSecurityEvent(kind, details);
    if (!event) return;
    this.#changed();
    if (!isImportant(event)) return;
    const { user = '' } = details;
    this.#tell({ kind: 'security', chat: user, from: user, text: '', event });
  }

  #tell(notice: Notice): void {
    for (const listener of this.#noticeListeners) listener(notice);
  }

  /** Whether the data is encrypted with a passphrase. */
  get hasPassphrase(): boolean {
    return this.#store.vault.exists;
  }

  /** Until the passphrase is entered, nothing else works. */
  get isLocked(): boolean {
    return this.#store.vault.isLocked;
  }

  /** Throws WrongPassphraseError. */
  async unlock(passphrase: string): Promise<void> {
    const failed = await this.#store.vault.unlock(passphrase);
    if (failed > 0) await this.#record('wrong-passphrase', { count: failed });
  }

  /** Encrypts everything stored on this device except private keys, which cannot be. */
  async setPassphrase(passphrase: string): Promise<void> {
    await this.#store.vault.enable(passphrase);
    await this.#record('vault-on');
  }

  async changePassphrase(oldPassphrase: string, newPassphrase: string): Promise<void> {
    await this.#store.vault.change(oldPassphrase, newPassphrase);
    await this.#record('passphrase-changed');
  }

  async removePassphrase(passphrase: string): Promise<void> {
    await this.#store.vault.disable(passphrase);
    await this.#record('vault-off');
  }

  /** Newest first. */
  async securityEvents(): Promise<SecurityEvent[]> {
    return this.#store.securityEvents();
  }

  async markEventsSeen(): Promise<void> {
    if (await this.#store.markEventsSeen()) this.#changed();
  }

  async keyState(): Promise<KeyState> {
    const { signedPrekey, previousPrekeys } = await this.#account();
    return {
      ...(await this.#store.countKeys()),
      signedPrekeyCreatedAt: signedPrekey.createdAt,
      previousPrekeys: previousPrekeys.length,
      oneTimePrekeysOnServer: this.#prekeysOnServer,
      onServer: this.#keysOnServer,
    };
  }

  /** Everyone whose keys we know, by name. */
  async verificationStates(): Promise<VerificationState[]> {
    return Promise.all(
      (await this.#store.contacts()).map(async (contact) => ({
        username: contact.username,
        state: contact.newIdentity ? 'changed' : contact.isVerified ? 'verified' : 'not-verified',
        verifiedAt: contact.verifiedAt ?? null,
        missingMessages: await this.#store.missingMessages(contact.username),
      })),
    );
  }

  /** Where this account is logged in, according to the server. */
  async logins(): Promise<Login[]> {
    return this.#api.logins();
  }

  /** Ends one login, or all except this one. */
  async endLogin(id?: string): Promise<void> {
    if (this.isLocked) throw new LockedError('The app is locked');
    await this.#api.endLogin(id);
    await this.#record('login-ended');
    this.#changed();
  }

  /** Ends our login on the server. Without a connection it ends by itself after some time. */
  async logOut(): Promise<void> {
    if (!this.#isLoggedIn) return;
    this.#isLoggedIn = false;
    await this.#api.logOut();
  }

  /** Deletes the account on the server, for good. The data on this device stays. */
  async deleteAccount(): Promise<void> {
    const { signingPrivateKey } = await this.#account();
    try {
      if (!this.#isLoggedIn) await this.#authenticate();
      const challenge = await this.#api.requestChallenge(this.username);
      const signature = await sign(signingPrivateKey, 'accountDeletion', challenge);
      await this.#api.deleteAccount(challenge, signature);
    } catch (error) {
      // Already deleted, for example when we did not hear the answer the last time.
      const isGone =
        error instanceof ApiError && ['unknown_user', 'login_failed'].includes(error.code);
      if (isGone) return;
      throw error;
    }
  }

  /**
   * An encrypted file with all chats, and the code that opens it. The code is not kept. It takes
   * everything out at once, so it needs the passphrase again, if there is one.
   */
  async makeBackup(passphrase = ''): Promise<{ code: string; file: Bytes }> {
    if (this.isLocked) throw new LockedError('The app is locked');
    if (this.hasPassphrase) await this.#store.vault.confirm(passphrase);
    const backup = await sealBackup(new TextEncoder().encode(await this.#store.exportBackup()));
    await this.#record('backup-made');
    return backup;
  }

  /** Adds the chats that are not here yet. Throws if the code is wrong or the file was changed. */
  async restoreBackup(file: Bytes, code: string): Promise<{ chats: number; messages: number }> {
    if (file.length > MAX_BACKUP_BYTES) throw new InvalidMessageError('The file is too large');
    const backup = await parseBackup(new TextDecoder().decode(await openBackup(code, file)));
    const added = await this.#store.importBackup(backup);
    await this.#record('backup-restored', { count: added.messages });
    this.#changed(...backup.conversations.map(({ peer }) => peer));
    if (this.#connection?.isOpen) void this.#sendBlocks();
    return added;
  }

  /** Calls the listener after any change. Returns a function that stops it. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Calls the listener for everything the user may want to know at once. */
  readonly onNotice = (listener: (notice: Notice) => void): (() => void) => {
    this.#noticeListeners.add(listener);
    return () => this.#noticeListeners.delete(listener);
  };

  /** Goes up with every change to any conversation. */
  get revision(): number {
    return this.#revision;
  }

  /** Goes up with every change to the messages or keys of one user. */
  revisionOf(peer: string): number {
    return this.#revisions.get(peer) ?? 0;
  }

  get status(): ConnectionStatus {
    return this.#status;
  }

  /** Connects, and stays connected until close() is called. */
  start(): void {
    if (this.#isRunning) return;
    this.#isRunning = true;
    this.#upkeepTimer = setInterval(() => {
      if (!this.#connection?.isOpen) return;
      void this.#oneAtATime(() => this.#renewKeys())
        .then(() => this.#checkOwnKeys())
        .catch((error: unknown) => {
          this.#report(error);
        });
    }, UPKEEP_INTERVAL_MS);
    this.#reconnectLoop = this.#stayConnected();
    this.#deleteExpired();
  }

  /** Checks the connection at once, for example when the computer wakes up. */
  wake(): void {
    this.#deleteExpired();
    this.#retryNow();
    this.#connection?.checkAlive();
  }

  /** Whether a user with exactly this name exists. */
  async userExists(username: string): Promise<boolean> {
    return this.#api.userExists(username);
  }

  /**
   * Saves a message and sends it as soon as possible, even if that is after a restart. Its
   * status shows how far it got.
   */
  async send(
    to: string,
    text: string,
    options: Pick<NewMessage, 'replyTo' | 'isForwarded'> = {},
  ): Promise<ChatMessage> {
    if (to === this.username) throw new SendError('You cannot message yourself');
    checkLength({ type: 'text', text });
    const message = await this.#store.addOutgoing(to, { text, ...options });
    this.#lastTyping.delete(to);
    this.#changed(to);
    this.#sendOutbox();
    return message;
  }

  /** Sends a message that did not arrive again, as a new one. Does nothing for others. */
  async sendAgain(peer: string, seq: number): Promise<void> {
    if (!(await this.#store.replaceFailed(peer, seq))) return;
    this.#changed(peer);
    this.#sendOutbox();
    this.#syncFiles();
  }

  /**
   * Encrypts a file with a key of its own and saves it here. It is uploaded as soon as possible, and
   * only then the message with the key is sent.
   */
  async sendFile(
    to: string,
    { content, ...details }: NewFile,
    text = '',
    options: Pick<NewMessage, 'replyTo' | 'isForwarded'> = {},
  ): Promise<ChatMessage> {
    if (to === this.username) throw new SendError('You cannot message yourself');
    if (content.length === 0) throw new SendError('The file is empty');
    if (content.length > LIMITS.fileBytes) throw new SendError('The file is larger than 25 MB');
    const { key, data } = await sealAttachment(content);
    const { token } = await createAttachmentToken();
    const file: FileReference = {
      ...details,
      name: cleanLine(details.name, LIMITS.fileName),
      token: toBase64(token),
      secret: toBase64(key.secret),
      hash: toBase64(key.hash),
      size: key.size,
    };
    checkLength({ type: 'file', file, text });
    const message = await this.#store.addOutgoing(to, { text, ...options, file, data });
    this.#changed(to);
    this.#sendOutbox();
    this.#syncFiles();
    return message;
  }

  /**
   * The decrypted file of a message. It is fetched from the server the first time, and kept here.
   * Throws FileError. Nothing that was changed on the way is ever returned.
   */
  async openFile(seq: number): Promise<Bytes> {
    const found = await this.#store.file(seq);
    if (!found) throw new FileError('gone');
    if (found.data) return openAttachment(keyOf(found.file), found.data).catch(damaged);
    const running = this.#downloads.get(seq);
    if (running) return running;
    const download = this.#fetchFile(seq, found.file).finally(() => {
      this.#downloads.delete(seq);
      this.#notify();
    });
    this.#downloads.set(seq, download);
    this.#notify();
    return download;
  }

  async #fetchFile(seq: number, file: FileReference): Promise<Bytes> {
    const id = toHex(await attachmentId(fromBase64(file.token)));
    const size = sealedSize(file.size);
    const { signal } = this.#closing;
    const data = await this.#api
      .downloadFile(id, file.token, size, signal)
      .catch((error: unknown) => {
        if (error instanceof InvalidMessageError) return damaged(error);
        const isGone = error instanceof ApiError && error.status === 404;
        throw new FileError(isGone ? 'gone' : 'interrupted', { cause: error });
      });
    if (data.length < size) throw new FileError('interrupted');
    const content = await openAttachment(keyOf(file), data).catch(damaged);
    // Without space it can still be shown now, and is fetched again the next time.
    await this.#store.saveFile(seq, data).catch((error: unknown) => {
      this.#report(error);
    });
    return content;
  }

  /** Whether a file is being fetched right now. */
  isFetching(seq: number): boolean {
    return this.#downloads.has(seq);
  }

  /** Sends the file of a message to another chat, encrypted again with a new key. */
  async forwardFile(seq: number, to: string, text: string): Promise<void> {
    const found = await this.#store.file(seq);
    if (!found) throw new SendError('The file does not exist any more');
    const content = await this.openFile(seq).catch((error: unknown) => {
      throw error instanceof FileError
        ? new SendError('The file could not be fetched, so it was not forwarded')
        : error;
    });
    const { token: _, secret: _2, hash: _3, size: _4, ...details } = found.file;
    await this.sendFile(to, { ...details, content }, text, { isForwarded: true });
  }

  /** Seconds that messages in a chat stay, or null if they are not deleted. */
  async timer(chat: string): Promise<number | null> {
    return this.#store.timer(chat);
  }

  /** Decides that for everyone in the chat, for messages from now on. */
  async setTimer(chat: string, expiresIn: number | null): Promise<void> {
    if (expiresIn !== null && !isLifetime(expiresIn)) {
      throw new SendError('Choose a time between 5 seconds and one year');
    }
    await this.#store.setTimer(chat, expiresIn);
    this.#changed(chat);
    this.#sendOutbox();
  }

  /** Deletes messages whose time is over, and comes back for the next ones. */
  #deleteExpired(): void {
    if (!this.#isRunning) return;
    clearTimeout(this.#expiryTimer);
    void this.#oneAtATime(() => this.#store.deleteExpired())
      .then(({ chats, next }) => {
        if (chats.size > 0) this.#changed(...chats);
        if (next === undefined || !this.#isRunning) return;
        clearTimeout(this.#expiryTimer);
        const delay = Math.min(Math.max(next - Date.now(), 0) + 1, MAX_TIMEOUT_MS);
        this.#expiryTimer = setTimeout(() => {
          this.#deleteExpired();
        }, delay);
      })
      .catch((error: unknown) => {
        this.#report(error);
      });
  }

  /** Uploads waiting files, and deletes others from the server. Never holds up other messages. */
  #syncFiles(): void {
    if (!this.#isRunning) return; // Runs again once connected.
    this.#hasFilesWork = true;
    this.#filesLoop ??= this.#runFiles();
  }

  async #runFiles(): Promise<void> {
    while (this.#hasFilesWork && this.#isRunning) {
      this.#hasFilesWork = false;
      if (!this.#connection?.isOpen) break;
      try {
        for (const seq of await this.#store.uploads()) await this.#uploadFile(seq);
        for (const token of await this.#store.removals()) {
          const id = toHex(await attachmentId(fromBase64(token)));
          await this.#api.deleteFile(id).catch((error: unknown) => {
            // Never uploaded, or deleted already.
            if (!(error instanceof ApiError && error.status === 404)) throw error;
          });
          await this.#store.forgetRemoval(token);
        }
      } catch (error) {
        this.#report(error);
        clearTimeout(this.#filesTimer);
        this.#filesTimer = setTimeout(() => {
          this.#syncFiles();
        }, this.#options.retryFilesMs ?? RETRY_DELAY_MS);
      }
    }
    this.#filesLoop = undefined;
  }

  async #uploadFile(seq: number): Promise<void> {
    const found = await this.#store.file(seq);
    if (!found?.data) return;
    const abort = new AbortController();
    this.#upload = { seq, abort };
    let problem: Problem | null = null;
    try {
      const id = toHex(await attachmentId(fromBase64(found.file.token)));
      await this.#api.uploadFile(id, found.data, abort.signal);
    } catch (error) {
      if (abort.signal.aborted) return; // Deleted, or the app was closed.
      problem = uploadProblem(error);
      if (!problem) throw error;
      this.#report(error);
    } finally {
      this.#upload = undefined;
    }
    const chat = await this.#oneAtATime(() => this.#store.finishUpload(seq, problem));
    if (chat === undefined) return;
    this.#changed(chat);
    this.#sendOutbox();
  }

  /** Stops an upload whose message is gone, and deletes what the server has of it. */
  async #afterDelete(): Promise<void> {
    if (this.#upload && !(await this.#store.uploads()).includes(this.#upload.seq)) {
      this.#upload.abort.abort();
    }
    this.#syncFiles();
  }

  /** Changes the text of one of our own messages, for everyone. */
  async editMessage(chat: string, seq: number, text: string): Promise<void> {
    checkLength({ type: 'text', text });
    await this.#change(chat, seq, ({ id, version = 0 }) => ({
      type: 'edit',
      id,
      text,
      version: version + 1,
    }));
  }

  /**
   * Deletes one of our own messages for everyone. This is a request: an app that was changed can
   * keep the text.
   */
  async deleteForAll(chat: string, seq: number): Promise<void> {
    await this.#change(chat, seq, ({ id }) => ({ type: 'delete', id }));
    await this.#afterDelete();
  }

  /** Deletes a message from this device only. */
  async deleteHere(chat: string, seq: number): Promise<void> {
    await this.#oneAtATime(() => this.#store.removeMessage(chat, seq));
    this.#changed(chat);
    await this.#afterDelete();
  }

  /** Sets our reaction to a message. Null takes it back. */
  async react(chat: string, seq: number, emoji: string | null): Promise<void> {
    await this.#change(chat, seq, ({ id }) => ({ type: 'reaction', id, emoji }));
  }

  /** In groups, only administrators can do this. */
  async pin(chat: string, seq: number, isPinned: boolean): Promise<void> {
    const group = groupIdOf(chat);
    if (group !== undefined && !(await this.#store.groupInfo(group))?.isAdmin) {
      throw new SendError('Only administrators can pin messages in a group');
    }
    await this.#change(chat, seq, ({ id }) => ({ type: 'pin', id, isPinned }));
  }

  async #change(
    chat: string,
    seq: number,
    make: (message: ChatMessage & { id: string }) => MessageChange,
  ): Promise<void> {
    if (!(await this.#store.changeForAll(chat, seq, make))) return;
    this.#changed(chat);
    this.#sendOutbox();
  }

  /** Messages that contain a text, newest first. The search never leaves this device. */
  async search(query: string): Promise<ChatMessage[]> {
    return this.#store.search(query);
  }

  async pinned(chat: string): Promise<ChatMessage[]> {
    return this.#store.pinned(chat);
  }

  /** How many messages have to be loaded to show this one. */
  async distanceTo(chat: string, seq: number): Promise<number> {
    return this.#store.distanceTo(chat, seq);
  }

  async setArchived(chat: string, isArchived: boolean): Promise<void> {
    await this.#store.setConversation(chat, { isArchived });
    this.#changed(chat);
  }

  /** No notifications from this chat until then. 0 ends it. */
  async mute(chat: string, mutedUntil: number): Promise<void> {
    await this.#store.setConversation(chat, { mutedUntil });
    this.#changed(chat);
  }

  async settings(): Promise<Settings> {
    return this.#store.settings();
  }

  async changeSettings(change: Partial<Settings>): Promise<void> {
    const { name, about } = change;
    await this.#store.changeSettings({
      ...change,
      ...(name === undefined ? {} : { name: cleanLine(name, LIMITS.name) }),
      ...(about === undefined ? {} : { about: cleanLine(about, LIMITS.about) }),
    });
    if (change.showsOnline === false) {
      for (const from of this.#online.keys()) this.#wentOffline(from);
    }
    this.#changed();
    this.#sendOutbox();
  }

  /** Everyone we are in contact with, or have blocked. */
  async people(): Promise<Person[]> {
    return this.#store.people();
  }

  async person(username: string): Promise<Person | undefined> {
    return this.#store.person(username);
  }

  /** Asks someone to be our contact, or agrees if they asked first. */
  async addContact(username: string): Promise<void> {
    if (username === this.username) throw new SendError('You cannot add yourself');
    await this.#store.addContact(username);
    this.#changed(username);
    this.#sendOutbox();
  }

  /**
   * Turns down a request and deletes its messages. What they send from now on is thrown away. They
   * are not told, and only see that nothing is delivered.
   */
  async declineContact(username: string): Promise<void> {
    await this.#oneAtATime(async () => {
      await this.#store.deleteConversation(username);
      await this.#store.setRelation(username, 'declined');
    });
    this.#changed(username);
  }

  /** They no longer get our name, and have to ask again before they learn what we have read. */
  async removeContact(username: string): Promise<void> {
    await this.#store.setRelation(username, 'none');
    this.#changed(username);
  }

  /** Takes effect here at once, and on the server as soon as it can be reached. */
  async setBlocked(username: string, isBlocked: boolean): Promise<void> {
    if (username === this.username) throw new SendError('You cannot block yourself');
    await this.#oneAtATime(() => this.#store.setBlocked(username, isBlocked));
    this.#changed(username);
    if (this.#connection?.isOpen) await this.#sendBlocks();
  }

  /** One at a time, or a block and its end could reach the server in the wrong order. */
  #sendBlocks(): Promise<void> {
    this.#lastBlocks = this.#lastBlocks.then(() => this.#sendBlocksOnce());
    return this.#lastBlocks;
  }

  /** Tells the server about blocks that it does not know yet. */
  async #sendBlocksOnce(): Promise<void> {
    try {
      for (const { username, isBlocked, isBlockPending } of await this.#store.people()) {
        if (!isBlockPending) continue;
        await this.#api.setBlocked(username, isBlocked).catch((error: unknown) => {
          // Without such a user there is nothing to block.
          if (!(error instanceof ApiError && error.code === 'unknown_user')) throw error;
        });
        await this.#store.blockIsKnown(username, isBlocked);
        this.#changed(username);
      }
    } catch (error) {
      this.#report(error); // Tried again with the next connection.
    }
  }

  /** Tells the other user that we are writing, if the settings allow it. Not in groups. */
  async startedTyping(chat: string): Promise<void> {
    const now = Date.now();
    if (now - (this.#lastTyping.get(chat) ?? 0) < TYPING_INTERVAL_MS) return;
    this.#lastTyping.set(chat, now);
    const person = await this.#store.person(chat);
    if (person?.relation !== 'accepted' || person.isBlocked) return;
    if ((await this.#store.settings()).sendsTyping) this.#connection?.sendTyping(chat);
  }

  /** Whether the other user told us a moment ago that they are writing. */
  isTyping(peer: string): boolean {
    return this.#typing.has(peer);
  }

  async #receiveTyping(from: string): Promise<void> {
    const person = await this.#store.person(from);
    if (person?.relation !== 'accepted' || person.isBlocked || !this.#isRunning) return;
    clearTimeout(this.#typing.get(from));
    const timer = setTimeout(() => {
      this.#stoppedTyping(from);
    }, TYPING_LIFETIME_MS);
    this.#typing.set(from, timer);
    this.#notify();
  }

  #stoppedTyping(from: string): void {
    clearTimeout(this.#typing.get(from));
    if (this.#typing.delete(from)) this.#notify();
  }

  /**
   * Asks a contact whether they are online, which tells them the same about us. Called again and
   * again while their chat is open. Does nothing unless the user has turned this on.
   */
  async askOnline(chat: string): Promise<void> {
    const now = Date.now();
    if (now - (this.#lastOnline.get(chat) ?? 0) < ONLINE_INTERVAL_MS) return;
    if (!this.#connection?.isOpen || !(await this.#sharesOnline(chat))) return;
    this.#lastOnline.set(chat, now);
    this.#connection.sendOnline(chat, true);
  }

  /** Whether a contact has the app open, if both share that. */
  isOnline(peer: string): boolean {
    return this.#online.has(peer);
  }

  async #sharesOnline(username: string): Promise<boolean> {
    const person = await this.#store.person(username);
    if (person?.relation !== 'accepted' || person.isBlocked) return false;
    return (await this.#store.settings()).showsOnline;
  }

  async #receiveOnline(from: string, isAsking: boolean): Promise<void> {
    if (!(await this.#sharesOnline(from)) || !this.#isRunning) return;
    if (isAsking) this.#connection?.sendOnline(from, false);
    clearTimeout(this.#online.get(from));
    const timer = setTimeout(() => {
      this.#wentOffline(from);
    }, ONLINE_LIFETIME_MS);
    this.#online.set(from, timer);
    this.#notify();
  }

  #wentOffline(from: string): void {
    clearTimeout(this.#online.get(from));
    if (this.#online.delete(from)) this.#notify();
  }

  async group(chat: string): Promise<GroupInfo | undefined> {
    const id = groupIdOf(chat);
    return id === undefined ? undefined : this.#store.groupInfo(id);
  }

  /** Creates a group and invites contacts. Returns the key of its chat. */
  async createGroup(name: string, usernames: string[]): Promise<string> {
    const { keys } = await this.#author();
    const nonce = toHex(crypto.getRandomValues(new Uint8Array(16)));
    const first: GroupAction = {
      do: 'create',
      name: cleanLine(name, LIMITS.name),
      about: '',
      keys,
      nonce,
    };
    const invitations = await this.#invitations(usernames);
    const id = await this.#changeGroup(null, [first, ...invitations]);
    return groupChat(id);
  }

  async invite(chat: string, usernames: string[]): Promise<void> {
    await this.#changeGroup(chat, await this.#invitations(usernames));
  }

  /** Accepts an invitation. */
  async joinGroup(chat: string): Promise<void> {
    await this.#changeGroup(chat, [{ do: 'join' }]);
  }

  /** Leaves a group, or turns down an invitation. */
  async leaveGroup(chat: string): Promise<void> {
    await this.#changeGroup(chat, [{ do: 'leave' }]);
  }

  async removeMember(chat: string, user: string): Promise<void> {
    await this.#changeGroup(chat, [{ do: 'remove', user }]);
  }

  async setAdmin(chat: string, user: string, isAdmin: boolean): Promise<void> {
    await this.#changeGroup(chat, [{ do: 'role', user, isAdmin }]);
  }

  async describeGroup(chat: string, name: string, about: string): Promise<void> {
    await this.#changeGroup(chat, [
      { do: 'info', name: cleanLine(name, LIMITS.name), about: cleanLine(about, LIMITS.about) },
    ]);
  }

  async #author() {
    const { identity, signingPrivateKey } = await this.#account();
    const keys: MemberKeys = {
      identityKey: toBase64(identity.identityKey),
      signingKey: toBase64(identity.signingKey),
    };
    return { username: this.username, signingKey: keys.signingKey, signingPrivateKey, keys };
  }

  /** An invitation names the keys that we know, so that all members use the same ones. */
  async #invitations(usernames: string[]): Promise<GroupAction[]> {
    const actions: GroupAction[] = [];
    for (const user of usernames) {
      const person = await this.#store.person(user);
      if (person?.relation !== 'accepted' || person.isBlocked) {
        throw new SendError(`${user} is not one of your contacts`);
      }
      const contact = await this.#store.contact(user);
      checkNotBlocked(contact);
      if (!contact) throw new SendError(`The keys of ${user} are not known yet`);
      const { identityKey, signingKey } = contact.identity;
      const keys = { identityKey: toBase64(identityKey), signingKey: toBase64(signingKey) };
      actions.push({ do: 'invite', user, keys });
    }
    return actions;
  }

  /** Makes changes that build on each other. Either all of them count or none. */
  async #changeGroup(chat: string | null, actions: GroupAction[]): Promise<string> {
    const id = await this.#oneAtATime(async () => {
      const known = chat === null ? undefined : groupIdOf(chat);
      const stored = known === undefined ? undefined : await this.#store.group(known);
      const view = stored && this.#store.viewOf(stored);
      if (chat !== null && !view) throw new SendError('This group is not known');
      if (stored?.restoredFrom) throw new SendError(RESTORED);
      const author = await this.#author();
      const changes: Change[] = [];
      let state: GroupState | null = view?.chain ?? null;
      for (const action of actions) {
        const made = await makeChange(state, author, action);
        if (!made) throw new SendError('The group does not allow this');
        changes.push(made.change);
        ({ state } = made);
      }
      if (!state) throw new SendError('There is nothing to change');
      await this.#store.saveOwnChanges(state.id, changes);
      return state.id;
    });
    this.#changed(groupChat(id));
    this.#sendOutbox();
    return id;
  }

  /**
   * Two administrators can change a group at the same moment, and then only one change counts. If
   * that was not ours, we make ours again on top of it, as far as the rules still allow it.
   */
  async #repeatLostChanges(id: string): Promise<void> {
    const stored = await this.#store.group(id);
    const view = stored && this.#store.viewOf(stored);
    if (!view || stored.restoredFrom) return;
    const done = new Set([...stored.settled, ...view.path.map(({ hash }) => hash)]);
    const lost = stored.changes
      .filter(({ hash, content }) => content.by === this.username && !done.has(hash))
      .sort((a, b) => a.content.number - b.content.number);
    if (lost.length === 0) return;
    const author = await this.#author();
    const changes: Change[] = [];
    let state: GroupState = view.chain;
    for (const { content } of lost) {
      const made = await makeChange(state, author, content.action);
      if (!made) continue; // No longer needed, or no longer allowed.
      changes.push(made.change);
      ({ state } = made);
    }
    const settled = lost.map(({ hash }) => hash);
    await this.#store.saveOwnChanges(id, changes, settled);
  }

  /**
   * Deletes the messages with one user from this device, and does not send those still waiting.
   * What we know about their keys stays, or the server could swap them without us noticing.
   */
  async deleteConversation(peer: string): Promise<void> {
    await this.#oneAtATime(() => this.#store.deleteConversation(peer));
    this.#changed(peer);
    await this.#afterDelete();
  }

  async conversations(): Promise<ConversationSummary[]> {
    return this.#store.conversations();
  }

  /** The newest messages of a chat, oldest first. */
  async messages(peer: string, limit = 100): Promise<ShownMessage[]> {
    return this.#store.messages(peer, limit);
  }

  async markRead(peer: string): Promise<void> {
    if (!(await this.#store.markRead(peer))) return;
    this.#deleteExpired();
    this.#changed(peer);
    this.#sendOutbox();
  }

  /** What we know about a user's keys. Undefined until the first message with them. */
  async contact(peer: string): Promise<ContactInfo | undefined> {
    const contact = await this.#store.contact(peer);
    if (!contact) return undefined;
    const { identity } = await this.#account();
    return {
      safetyNumber: await safetyNumber(
        { username: this.username, identity },
        { username: peer, identity: contact.newIdentity ?? contact.identity },
      ),
      isVerified: contact.isVerified ?? false,
      verifiedAt: contact.verifiedAt ?? null,
      wasVerified: contact.wasVerified ?? false,
      hasNewKeys: contact.newIdentity !== undefined,
      missingMessages: await this.#store.missingMessages(peer),
      unconfirmedMessages: await this.#store.unconfirmedMessages(peer),
    };
  }

  /** Records whether the user has compared the safety number. */
  async markVerified(peer: string, isVerified = true): Promise<void> {
    if (await this.#store.markVerified(peer, isVerified)) {
      await this.#record(isVerified ? 'verified' : 'unverified', { user: peer });
    }
    this.#changed(peer);
  }

  /**
   * Compares the number that the contact read out or sent another way with ours. Marks the contact
   * as verified if they are the same, and warns if they are not.
   */
  async compareSafetyNumber(
    peer: string,
    typed: string,
  ): Promise<'same' | 'different' | 'incomplete'> {
    const info = await this.contact(peer);
    const digits = typed.replace(/\D/g, '');
    const ours = info?.safetyNumber.replace(/\D/g, '');
    if (!ours || digits.length !== ours.length) return 'incomplete';
    if (digits !== ours) {
      await this.#store.markVerified(peer, false);
      await this.#record('verification-failed', { user: peer });
      this.#changed(peer);
      return 'different';
    }
    if (!info?.hasNewKeys) await this.markVerified(peer);
    return 'same';
  }

  /** Allows sending again, using the new keys. They are not verified yet. */
  async acceptNewKeys(peer: string): Promise<void> {
    await this.#oneAtATime(() => this.#store.acceptNewIdentity(peer));
    this.#waitingForPrekey.delete(peer);
    await this.#record('keys-accepted', { user: peer });
    this.#changed(peer);
  }

  /** Disconnects after finishing the messages already received. */
  async close(): Promise<void> {
    this.#isRunning = false;
    clearTimeout(this.#outboxTimer);
    clearInterval(this.#upkeepTimer);
    for (const from of this.#typing.keys()) this.#stoppedTyping(from);
    for (const from of this.#online.keys()) this.#wentOffline(from);
    clearTimeout(this.#filesTimer);
    clearTimeout(this.#expiryTimer);
    this.#upload?.abort.abort();
    this.#closing.abort();
    this.#connection?.close();
    this.#retryNow();
    await Promise.all([this.#reconnectLoop, this.#outboxLoop, this.#filesLoop]);
    await Promise.allSettled(this.#downloads.values());
    await Promise.all([this.#lastTask, this.#lastBlocks]);
    this.#store.close();
  }

  /** Something about these chats changed. */
  #changed(...chats: string[]): void {
    this.#revision += 1;
    for (const chat of chats) this.#revisions.set(chat, this.revisionOf(chat) + 1);
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  #setStatus(status: ConnectionStatus): void {
    if (this.#status === status) return;
    this.#status = status;
    this.#notify();
  }

  async #stayConnected(): Promise<void> {
    let failures = 0;
    let isRepeated = false;
    while (this.#isRunning) {
      this.#setStatus('connecting');
      try {
        if (!this.#isLoggedIn) await this.logIn();
        this.#connection = await this.#connect();
        failures = 0;
        isRepeated = false;
        this.#setStatus('online');
        void this.#sendBlocks();
        this.#sendOutbox();
        this.#syncFiles();
        await this.#connection.closed;
      } catch (error) {
        if (error instanceof ApiError && ['unknown_user', 'login_failed'].includes(error.code)) {
          if (error.code === 'login_failed') {
            // Once can be a challenge that expired, for example while the computer slept. Twice
            // means that the server checks our signature with a key that is not ours.
            if (!isRepeated) {
              isRepeated = true;
              continue;
            }
            await this.#noteOwnKeys(false).catch((problem: unknown) => {
              this.#report(problem);
            });
          }
          if (error.code === 'unknown_user') {
            await this.#record('login-refused').catch((problem: unknown) => {
              this.#report(problem);
            });
          }
          this.#setStatus('refused');
          return;
        }
        // Browsers do not say why a WebSocket failed. The session may have expired.
        this.#isLoggedIn = false;
      }
      this.#setStatus('offline');
      failures += 1;
      await this.#waitToReconnect(failures);
    }
  }

  async #connect(): Promise<Connection> {
    const url = `${this.#options.serverUrl.replace(/^http/, 'ws')}/ws`;
    const socket = this.#options.createSocket?.(url) ?? new WebSocket(url);
    const connection = await Connection.open(socket, {
      onMessage: (message) => {
        void this.#oneAtATime(() => this.#receive(message));
      },
      onPrekeys: (remaining) => {
        this.#prekeysOnServer = remaining;
        void this.#oneAtATime(() => this.#refillPrekeys()).catch((error: unknown) => {
          this.#report(error); // The server tells us again after the next use or connection.
        });
      },
      onLogin: () => {
        void this.#checkAccount();
      },
      onTyping: (from) => {
        void this.#receiveTyping(from).catch((error: unknown) => {
          this.#report(error);
        });
      },
      onOnline: (from, isAsking) => {
        void this.#receiveOnline(from, isAsking).catch((error: unknown) => {
          this.#report(error);
        });
      },
      onError: (error) => {
        this.#options.onError?.(error);
      },
    });
    // close() may have been called while we were connecting.
    if (!this.#isRunning) connection.close();
    return connection;
  }

  /** Waits longer after each failure, with some randomness so clients do not all return at once. */
  async #waitToReconnect(failures: number): Promise<void> {
    if (!this.#isRunning) return;
    const first = this.#options.reconnectDelayMs ?? 1000;
    const delay = Math.min(first * 2 ** (failures - 1), MAX_RECONNECT_DELAY_MS);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, delay * (0.5 + Math.random() / 2));
      this.#retryNow = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  /** Starts sending what is in the outbox, or makes sure a run in progress sees new entries. */
  #sendOutbox(): void {
    if (!this.#isRunning) return; // Runs again once connected.
    this.#hasOutboxWork = true;
    this.#outboxLoop ??= this.#runOutbox();
  }

  async #runOutbox(): Promise<void> {
    while (this.#hasOutboxWork && this.#isRunning) {
      this.#hasOutboxWork = false;
      try {
        await this.#sendOutboxOnce();
      } catch (error) {
        this.#report(error);
        this.#retryOutboxLater();
      }
    }
    this.#outboxLoop = undefined;
  }

  /**
   * Sends one entry at a time, waiting for each confirmation, so messages arrive in order. An
   * entry leaves the outbox only when confirmed. If the answer is lost, the same message is sent
   * again, and the recipient ignores the copy because it has the same ID.
   */
  async #sendOutboxOnce(): Promise<void> {
    const now = Date.now();
    const blockedPeers = new Set<string>(
      [...this.#waitingForPrekey].flatMap(([peer, until]) => (until > now ? [peer] : [])),
    );
    if (blockedPeers.size > 0) this.#retryOutboxLater(OLD_PREKEY_RETRY_MS);
    if (!this.#connection?.isOpen) return;
    for (const entry of await this.#store.outbox()) {
      if (blockedPeers.has(entry.peer)) continue;
      try {
        const payload = await this.#oneAtATime(() => this.#payloadFor(entry));
        if (!payload) continue;
        const expiresAt = await this.#connection.send(entry.peer, payload);
        await this.#store.markSent(entry, expiresAt);
        if (entry.messageSeq === null) continue; // Receipts are not shown.
        this.#changed(chatOf(entry));
        if ('expiresIn' in entry.content) this.#deleteExpired();
      } catch (error) {
        const problem = permanentProblem(error);
        if (problem) {
          if (error instanceof IdentityChangedError) await this.#blockChanged(entry.peer, error);
          await this.#store.markFailed(entry, problem);
          this.#changed(entry.peer, chatOf(entry));
          this.#report(error);
        } else if (error instanceof ConnectionLostError) {
          return; // Continues after reconnecting.
        } else if (error instanceof OldPrekeyError) {
          this.#waitingForPrekey.set(entry.peer, Date.now() + OLD_PREKEY_RETRY_MS);
          blockedPeers.add(entry.peer);
          this.#retryOutboxLater(OLD_PREKEY_RETRY_MS);
          this.#report(error);
          await this.#record('old-prekey', { user: entry.peer });
        } else {
          this.#retryOutboxLater();
          // A full queue only concerns this recipient. Anything else concerns every message.
          if (!(error instanceof RefusedError && error.code === 'queue_full')) return;
          blockedPeers.add(entry.peer);
        }
      }
    }
  }

  async #blockChanged(peer: string, { newIdentity }: IdentityChangedError): Promise<void> {
    if (await this.#store.blockChangedIdentity(peer, newIdentity)) {
      await this.#record('keys-changed', { user: peer });
    }
  }

  #retryOutboxLater(delay = RETRY_DELAY_MS): void {
    clearTimeout(this.#outboxTimer);
    this.#outboxTimer = setTimeout(() => {
      this.#sendOutbox();
    }, delay);
  }

  /** The encrypted form of an outbox entry, or null if it must no longer be sent. */
  async #payloadFor(entry: OutboxEntry): Promise<Bytes | null> {
    checkNotBlocked(await this.#store.contact(entry.peer));
    // The keys may have changed, and been accepted, since the outbox was read.
    if (!(await this.#store.isWaiting(entry))) return null;
    return entry.payload ?? (await this.#seal(entry));
  }

  /** Encrypts an outbox entry, starting a session first if needed. */
  async #seal({ peer, content, ...rest }: OutboxEntry): Promise<Bytes> {
    const session = (await this.#store.sendingSession(peer)) ?? (await this.#startSession(peer));
    const recipient = (await this.#store.contact(peer))?.identity;
    if (!recipient) throw new UnknownSessionError(`No identity is saved for ${peer}`);
    if (rest.expects && !hasKeys(recipient, rest.expects)) {
      throw new MemberKeysError(`The group knows other keys for ${peer}`);
    }
    const { identity } = await this.#account();
    const reference: SessionReference = session.handshake
      ? { type: 'handshake', handshake: session.handshake }
      : { type: 'session', sessionId: fromHex(session.id) };
    const { message: payload, state: ratchet } = await sealMessage(
      session.ratchet,
      { senderId: this.username, recipientId: peer, sender: identity, recipient },
      reference,
      encodeContent(content),
    );
    const { messageId } = readUnverifiedHeader(payload);
    const entry = { peer, content, ...rest };
    await this.#store.saveSealed(entry, payload, toHex(messageId), { ...session, ratchet });
    return payload;
  }

  #report(error: unknown): void {
    if (error instanceof TakenOverError) void this.close();
    this.#options.onError?.(error instanceof Error ? error : new Error(String(error)));
  }

  async #createAccount(): Promise<Account> {
    const [identityPair, signingPair] = await Promise.all([
      generateEcdhKeyPair(),
      generateSigningKeyPair(),
    ]);
    const account: Account = {
      identity: await createSignedIdentity(identityPair, signingPair),
      identityPrivateKey: identityPair.privateKey,
      signingPrivateKey: signingPair.privateKey,
      signedPrekey: await createSignedPrekey(signingPair.privateKey, 1),
      previousPrekeys: [],
      nextPrekeyId: 1,
      isRegistered: false,
    };
    await this.#store.createAccount(account);
    await this.#store.addPrekeys(await generatePrekeys(this.#prekeyLevels.full));
    return account;
  }

  async #account(): Promise<Account> {
    const account = await this.#store.account();
    if (!account) throw new Error('There is no account on this device');
    return account;
  }

  async #canLogIn(): Promise<boolean> {
    try {
      await this.logIn();
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'login_failed') return false;
      throw error;
    }
  }

  async #refillPrekeys(): Promise<void> {
    const { full, low } = this.#prekeyLevels;
    if (this.#prekeysOnServer >= low) return;
    // Saved before they are uploaded, so the server never offers a key we do not have.
    const prekeys: OneTimePrekey[] = await this.#store.addPrekeys(
      await generatePrekeys(full - this.#prekeysOnServer),
    );
    this.#prekeysOnServer = await this.#api.uploadPrekeys(prekeys);
  }

  async #startSession(peer: string): Promise<Session> {
    const bundle = await this.#api.fetchBundle(peer);
    const contact = await this.#store.contact(peer);
    checkIdentity(peer, contact?.identity, bundle.identity);
    const { secret, sessionId, handshake } = await startHandshake(await this.#account(), bundle);
    const { keyId, createdAt } = bundle.signedPrekey;
    const isOlder =
      contact?.prekeyId !== undefined && (createdAt === null || keyId < contact.prekeyId);
    if (isOlder || (createdAt !== null && createdAt < Date.now() - MAX_PREKEY_AGE_MS)) {
      throw new OldPrekeyError(`The server offers an old key of ${peer}`);
    }
    const session: Session = {
      peer,
      id: toHex(sessionId),
      ratchet: await startRatchet(secret, bundle.signedPrekey.publicKey),
      handshake,
    };
    // Saved before anything is sent, so we can always read the reply.
    await this.#store.saveNewSession(
      session,
      bundle.identity,
      createdAt === null ? undefined : keyId,
    );
    this.#waitingForPrekey.delete(peer);
    await this.#record('session-started', { user: peer });
    if (!bundle.oneTimePrekey) await this.#record('no-one-time-prekey', { user: peer });
    return session;
  }

  /** Decrypts, saves and then acknowledges one message. Never throws. */
  async #receive({ id, from, payload }: IncomingMessage): Promise<void> {
    try {
      const effects = await this.#openAndSave(from, payload);
      this.#connection?.acknowledge(id);
      this.#changed(from, ...(effects?.chats ?? []));
      if (effects?.notice) this.#tell(effects.notice);
      this.#sendOutbox(); // Tells the sender that the message arrived.
    } catch (error) {
      this.#report(error);
      // A message that can never be read is acknowledged, or it would block the queue for good.
      // After other errors, such as a full disk, the server keeps it and sends it again.
      if (!PERMANENT_ERRORS.some((type) => error instanceof type)) return;
      const problem = error instanceof IdentityChangedError ? 'identity_changed' : 'unreadable';
      try {
        if (error instanceof IdentityChangedError) await this.#blockChanged(from, error);
        await this.#store.saveUnreadable(from, id, problem);
        if (error instanceof ReplayError) {
          await this.#record('replay-refused', { user: from });
        } else if (problem === 'unreadable') {
          await this.#recordUnreadable(from);
        }
        this.#connection?.acknowledge(id);
        this.#changed(from);
        this.#sendOutbox(); // Marks waiting messages as not sent if the peer is blocked now.
      } catch (storeError) {
        this.#report(storeError);
      }
    }
  }

  /** The server can invent senders, so only those we know are named. The others share one event. */
  async #recordUnreadable(from: string): Promise<void> {
    const isKnown = (await this.#store.contact(from)) !== undefined;
    await this.#record('decryption-failed', isKnown ? { user: from } : {});
  }

  async #openAndSave(from: string, encodedPayload: string): Promise<Effects | undefined> {
    const payload = fromBase64(encodedPayload);
    const { session: reference, messageId } = readUnverifiedHeader(payload);
    // The server repeats a message when our acknowledgement was lost.
    if (await this.#store.isHandled(from, toHex(messageId))) return undefined;

    const handshake = reference.type === 'handshake' ? reference.handshake : null;
    const sessionId = toHex(
      reference.type === 'handshake'
        ? await sessionIdFor(reference.handshake.ephemeralKey)
        : reference.sessionId,
    );
    const known = await this.#store.findKeys(from, sessionId, handshake?.oneTimePrekeyId ?? null);
    const account = await this.#account();

    let { ratchet } = known.session ?? {};
    let sender = known.identity;
    if (!ratchet) {
      if (!handshake) throw new UnknownSessionError('The message belongs to an unknown session');
      checkIdentity(from, known.identity, handshake.identity);
      if (known.hasEnded) {
        throw new ReplayError('The message starts a session that has ended');
      }
      const isMissingPrekey = handshake.oneTimePrekeyId !== null && !known.oneTimePrekey;
      const signedPrekey = [account.signedPrekey, ...account.previousPrekeys].find(
        ({ keyId }) => keyId === handshake.signedPrekeyId,
      );
      if (!signedPrekey || isMissingPrekey) {
        throw new UnknownSessionError('The message uses a prekey this device does not have');
      }
      const { secret } = await acceptHandshake(
        account,
        {
          signedPrekey: signedPrekey.privateKey,
          oneTimePrekey: known.oneTimePrekey?.privateKey ?? null,
        },
        handshake,
      );
      ratchet = await acceptRatchet(secret, signedPrekey);
      sender = handshake.identity;
    }
    if (!sender) throw new UnknownSessionError(`No identity is saved for ${from}`);

    const { header, text, state } = await openMessage(
      ratchet,
      { senderId: from, recipientId: this.username, sender, recipient: account.identity },
      payload,
    );
    const content = decodeContent(text);
    // The signatures have to be checked first, because the database does not wait for that.
    const isLog = content.type === 'group-log';
    if ((content.type === 'text' || content.type === 'file') && !content.in) {
      this.#stoppedTyping(from);
    }
    const message = {
      peer: from,
      id: toHex(header.messageId),
      // The sender's clock may be wrong, but a message cannot come from the future.
      sentAt: Math.min(header.sentAt, Date.now()),
      content,
      // Only a message that was skipped uses up one of these keys.
      ...(state.skippedKeys.length < ratchet.skippedKeys.length ? { isLate: true as const } : {}),
      ...(isLog ? { changes: await openChanges(content.changes) } : {}),
    };
    // The sender has the session, so our own messages no longer need the handshake.
    const session: Session = {
      ...known.session,
      peer: from,
      id: sessionId,
      ratchet: state,
      handshake: null,
    };
    const usedPrekeyId = known.session ? null : (handshake?.oneTimePrekeyId ?? null);
    const effects = await this.#store.saveReceived(message, session, sender, usedPrekeyId);
    if (!known.session) await this.#record('session-started', { user: from });
    if (state.skippedKeys.length > ratchet.skippedKeys.length) {
      const count = await this.#store.missingMessages(from);
      if (count > 0) await this.#record('messages-missing', { user: from, count });
    }
    if (isLog) {
      // Whatever goes wrong here, the message itself is saved. The next change tries again.
      await this.#repeatLostChanges(content.group).catch((error: unknown) => {
        this.#report(error);
      });
    }
    return effects;
  }

  /** Runs tasks that read and change sessions in order, never overlapping. */
  #oneAtATime<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#lastTask.then(task);
    this.#lastTask = result.catch(() => undefined);
    return result;
  }
}

/** The chat that an entry in the outbox belongs to. */
function chatOf({ peer, content }: OutboxEntry): string {
  return 'in' in content ? groupChat(content.in.group) : peer;
}

/** Throws if something does not fit into one message, with room for what comes with it. */
function checkLength(content: Content): void {
  if (new TextEncoder().encode(encodeContent(content)).length > MAX_CONTENT_BYTES) {
    throw new SendError('The message is too long');
  }
}

const keyOf = ({ secret, hash, size }: FileReference): AttachmentKey => ({
  secret: fromBase64(secret),
  hash: fromBase64(hash),
  size,
});

const damaged = (cause: unknown): never => {
  throw new FileError('damaged', { cause });
};

/** Why the server will not take a file, or null if trying again may help. */
function uploadProblem(error: unknown): Problem | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === 'quota_exceeded') return 'file_quota';
  // A server without space for files, or an older one that does not know them.
  return [404, 409, 413].includes(error.status) || error.code === 'server_full'
    ? 'file_refused'
    : null;
}

/** Why a message can never be sent, or null if trying again may help. */
function permanentProblem(error: unknown): Problem | null {
  if (error instanceof IdentityChangedError || error instanceof MemberKeysError) {
    return 'identity_changed';
  }
  if (error instanceof InvalidSignatureError || error instanceof InvalidPublicKeyError) {
    return 'invalid_keys';
  }
  if (!(error instanceof ApiError || error instanceof RefusedError)) return null;
  return error.code === 'unknown_user' || error.code === 'blocked' ? error.code : null;
}

async function createSignedPrekey(signingKey: CryptoKey, keyId: number): Promise<OwnPrekey> {
  const { publicKey, privateKey } = await generateEcdhKeyPair();
  const prekey = { keyId, createdAt: Date.now(), publicKey: await exportPublicKey(publicKey) };
  return { ...prekey, signature: await signPrekey(signingKey, prekey), privateKey };
}

async function generatePrekeys(count: number): Promise<NewPrekey[]> {
  return Promise.all(
    Array.from({ length: count }, async () => {
      const { publicKey, privateKey } = await generateEcdhKeyPair();
      return { publicKey: await exportPublicKey(publicKey), privateKey };
    }),
  );
}
