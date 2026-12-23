import {
  type Bytes,
  DecryptionError,
  InvalidMessageError,
  InvalidPublicKeyError,
  InvalidSignatureError,
  type SessionReference,
  acceptHandshake,
  acceptRatchet,
  createSignedIdentity,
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
import { Api } from './api.ts';
import { Connection, type IncomingMessage } from './connection.ts';
import { decodeContent, encodeContent } from './content.ts';
import { fromBase64, fromHex, toHex } from './encoding.ts';
import {
  ApiError,
  ConnectionLostError,
  IdentityChangedError,
  RefusedError,
  SendError,
  TakenOverError,
  UnknownSessionError,
} from './errors.ts';
import {
  type Account,
  type ChatMessage,
  type ConversationSummary,
  KeyStore,
  type NewPrekey,
  type OneTimePrekey,
  type OutboxEntry,
  type Problem,
  type Session,
  checkIdentity,
  checkNotBlocked,
} from './key-store.ts';

const SIGNED_PREKEY_ID = 1;
/** The server accepts 32 KiB. This leaves room for the header, the IV and the tag. */
const MAX_CONTENT_BYTES = 31 * 1024;
const MAX_RECONNECT_DELAY_MS = 30_000;
const RETRY_DELAY_MS = 10_000;

/** Problems with the message itself. Trying again would fail in the same way. */
const PERMANENT_ERRORS = [
  DecryptionError,
  IdentityChangedError,
  InvalidMessageError,
  InvalidPublicKeyError,
  InvalidSignatureError,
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
  /** The keys changed, and nothing is sent until the user accepts the new ones. */
  hasNewKeys: boolean;
  /**
   * Messages from this user that we know were sent, because later ones arrived, but that never
   * arrived or could not be read. The newest ones cannot be noticed.
   */
  missingMessages: number;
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
  readonly #listeners = new Set<() => void>();
  #revision = 0;
  readonly #revisions = new Map<string, number>();
  #status: ConnectionStatus = 'offline';
  #isRunning = false;
  /** False when we have no session, or do not know. */
  #isLoggedIn = false;
  #reconnectLoop: Promise<void> = Promise.resolve();
  #retryNow: () => void = () => undefined;
  #outboxLoop: Promise<void> | undefined;
  #hasOutboxWork = false;
  #outboxTimer: ReturnType<typeof setTimeout> | undefined;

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
    const { signingPrivateKey } = await this.#account();
    const challenge = await this.#api.requestChallenge(this.username);
    const signature = await sign(signingPrivateKey, 'loginChallenge', challenge);
    this.#prekeysOnServer = await this.#api.logIn(this.username, challenge, signature);
    this.#isLoggedIn = true;
    await this.#refillPrekeys();
  }

  /** Calls the listener after any change. Returns a function that stops it. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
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
    this.#reconnectLoop = this.#stayConnected();
  }

  /** Checks the connection at once, for example when the computer wakes up. */
  wake(): void {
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
  async send(to: string, text: string): Promise<ChatMessage> {
    if (to === this.username) throw new SendError('You cannot message yourself');
    const content = encodeContent({ type: 'text', text });
    if (new TextEncoder().encode(content).length > MAX_CONTENT_BYTES) {
      throw new SendError('The message is too long');
    }
    const message = await this.#store.addOutgoing(to, text);
    this.#changed(to);
    this.#sendOutbox();
    return message;
  }

  /** Sends a failed message again, as a new one. Does nothing if it has not failed. */
  async sendAgain(peer: string, seq: number): Promise<void> {
    if (!(await this.#store.replaceFailed(peer, seq))) return;
    this.#changed(peer);
    this.#sendOutbox();
  }

  /**
   * Deletes the messages with one user from this device, and does not send those still waiting.
   * What we know about their keys stays, or the server could swap them without us noticing.
   */
  async deleteConversation(peer: string): Promise<void> {
    await this.#oneAtATime(() => this.#store.deleteConversation(peer));
    this.#changed(peer);
  }

  async conversations(): Promise<ConversationSummary[]> {
    return this.#store.conversations();
  }

  /** The newest messages with one user, oldest first. */
  async messages(peer: string, limit = 100): Promise<ChatMessage[]> {
    return this.#store.messages(peer, limit);
  }

  async markRead(peer: string): Promise<void> {
    if (await this.#store.markRead(peer)) this.#changed(peer);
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
      hasNewKeys: contact.newIdentity !== undefined,
      missingMessages: await this.#store.missingMessages(peer),
    };
  }

  /** Records whether the user has compared the safety number. */
  async markVerified(peer: string, isVerified = true): Promise<void> {
    await this.#store.markVerified(peer, isVerified);
    this.#changed(peer);
  }

  /** Allows sending again, using the new keys. They are not verified yet. */
  async acceptNewKeys(peer: string): Promise<void> {
    await this.#oneAtATime(() => this.#store.acceptNewIdentity(peer));
    this.#changed(peer);
  }

  /** Disconnects after finishing the messages already received. */
  async close(): Promise<void> {
    this.#isRunning = false;
    clearTimeout(this.#outboxTimer);
    this.#connection?.close();
    this.#retryNow();
    await Promise.all([this.#reconnectLoop, this.#outboxLoop]);
    await this.#lastTask;
    this.#store.close();
  }

  /** Something about one user changed. */
  #changed(peer: string): void {
    this.#revision += 1;
    this.#revisions.set(peer, this.revisionOf(peer) + 1);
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
    while (this.#isRunning) {
      this.#setStatus('connecting');
      try {
        if (!this.#isLoggedIn) await this.logIn();
        this.#connection = await this.#connect();
        failures = 0;
        this.#setStatus('online');
        this.#sendOutbox();
        await this.#connection.closed;
      } catch (error) {
        if (error instanceof ApiError && ['unknown_user', 'login_failed'].includes(error.code)) {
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
    const blockedPeers = new Set<string>();
    if (!this.#connection?.isOpen) return;
    for (const entry of await this.#store.outbox()) {
      if (blockedPeers.has(entry.peer)) continue;
      try {
        const payload = await this.#oneAtATime(() => this.#payloadFor(entry));
        if (!payload) continue;
        await this.#connection.send(entry.peer, payload);
        await this.#store.markSent(entry);
        if (entry.messageSeq !== null) this.#changed(entry.peer); // Receipts are not shown.
      } catch (error) {
        const problem = permanentProblem(error);
        if (problem) {
          if (error instanceof IdentityChangedError) {
            await this.#store.blockChangedIdentity(entry.peer, error.newIdentity);
          }
          await this.#store.markFailed(entry, problem);
          this.#changed(entry.peer);
          this.#report(error);
        } else if (error instanceof ConnectionLostError) {
          return; // Continues after reconnecting.
        } else {
          this.#retryOutboxLater();
          // A full queue only concerns this recipient. Anything else concerns every message.
          if (!(error instanceof RefusedError && error.code === 'queue_full')) return;
          blockedPeers.add(entry.peer);
        }
      }
    }
  }

  #retryOutboxLater(): void {
    clearTimeout(this.#outboxTimer);
    this.#outboxTimer = setTimeout(() => {
      this.#sendOutbox();
    }, RETRY_DELAY_MS);
  }

  /** The encrypted form of an outbox entry, or null if it must no longer be sent. */
  async #payloadFor(entry: OutboxEntry): Promise<Bytes | null> {
    checkNotBlocked(await this.#store.contact(entry.peer));
    // The keys may have changed, and been accepted, since the outbox was read.
    if (!(await this.#store.isWaiting(entry))) return null;
    return entry.payload ?? (await this.#seal(entry));
  }

  /** Encrypts an outbox entry, starting a session first if needed. */
  async #seal({ peer, content, ...rest }: OutboxEntry) {
    const session = (await this.#store.sendingSession(peer)) ?? (await this.#startSession(peer));
    const recipient = (await this.#store.contact(peer))?.identity;
    if (!recipient) throw new UnknownSessionError(`No identity is saved for ${peer}`);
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
    const [identityPair, signingPair, signedPrekeyPair] = await Promise.all([
      generateEcdhKeyPair(),
      generateSigningKeyPair(),
      generateEcdhKeyPair(),
    ]);
    const publicKey = await exportPublicKey(signedPrekeyPair.publicKey);
    const account: Account = {
      identity: await createSignedIdentity(identityPair, signingPair),
      identityPrivateKey: identityPair.privateKey,
      signingPrivateKey: signingPair.privateKey,
      signedPrekey: {
        keyId: SIGNED_PREKEY_ID,
        publicKey,
        signature: await sign(signingPair.privateKey, 'signedPrekey', publicKey),
        privateKey: signedPrekeyPair.privateKey,
      },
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
    checkIdentity(peer, (await this.#store.contact(peer))?.identity, bundle.identity);
    const { secret, sessionId, handshake } = await startHandshake(await this.#account(), bundle);
    const session: Session = {
      peer,
      id: toHex(sessionId),
      ratchet: await startRatchet(secret, bundle.signedPrekey.publicKey),
      handshake,
    };
    // Saved before anything is sent, so we can always read the reply.
    await this.#store.saveNewSession(session, bundle.identity);
    return session;
  }

  /** Decrypts, saves and then acknowledges one message. Never throws. */
  async #receive({ id, from, payload }: IncomingMessage): Promise<void> {
    try {
      await this.#openAndSave(from, payload);
      this.#connection?.acknowledge(id);
      this.#changed(from);
      this.#sendOutbox(); // Tells the sender that the message arrived.
    } catch (error) {
      this.#report(error);
      // A message that can never be read is acknowledged, or it would block the queue for good.
      // After other errors, such as a full disk, the server keeps it and sends it again.
      if (!PERMANENT_ERRORS.some((type) => error instanceof type)) return;
      const problem = error instanceof IdentityChangedError ? 'identity_changed' : 'unreadable';
      try {
        if (error instanceof IdentityChangedError) {
          await this.#store.blockChangedIdentity(from, error.newIdentity);
        }
        await this.#store.saveUnreadable(from, id, problem);
        this.#connection?.acknowledge(id);
        this.#changed(from);
        this.#sendOutbox(); // Marks waiting messages as not sent if the peer is blocked now.
      } catch (storeError) {
        this.#report(storeError);
      }
    }
  }

  async #openAndSave(from: string, encodedPayload: string): Promise<void> {
    const payload = fromBase64(encodedPayload);
    const { session: reference, messageId } = readUnverifiedHeader(payload);
    // The server repeats a message when our acknowledgement was lost.
    if (await this.#store.isHandled(from, toHex(messageId))) return;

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
      const isMissingPrekey = handshake.oneTimePrekeyId !== null && !known.oneTimePrekey;
      if (handshake.signedPrekeyId !== account.signedPrekey.keyId || isMissingPrekey) {
        throw new UnknownSessionError('The message uses a prekey this device does not have');
      }
      const { secret } = await acceptHandshake(
        account,
        {
          signedPrekey: account.signedPrekey.privateKey,
          oneTimePrekey: known.oneTimePrekey?.privateKey ?? null,
        },
        handshake,
      );
      ratchet = await acceptRatchet(secret, account.signedPrekey);
      sender = handshake.identity;
    }
    if (!sender) throw new UnknownSessionError(`No identity is saved for ${from}`);

    const { header, text, state } = await openMessage(
      ratchet,
      { senderId: from, recipientId: this.username, sender, recipient: account.identity },
      payload,
    );
    const message = {
      peer: from,
      id: toHex(header.messageId),
      // The sender's clock may be wrong, but a message cannot come from the future.
      sentAt: Math.min(header.sentAt, Date.now()),
      content: decodeContent(text),
    };
    // The sender has the session, so our own messages no longer need the handshake.
    const session: Session = { peer: from, id: sessionId, ratchet: state, handshake: null };
    const usedPrekeyId = known.session ? null : (handshake?.oneTimePrekeyId ?? null);
    await this.#store.saveReceived(message, session, sender, usedPrekeyId);
  }

  /** Runs tasks that read and change sessions in order, never overlapping. */
  #oneAtATime<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#lastTask.then(task);
    this.#lastTask = result.catch(() => undefined);
    return result;
  }
}

/** Why a message can never be sent, or null if trying again may help. */
function permanentProblem(error: unknown): Problem | null {
  if (error instanceof IdentityChangedError) return 'identity_changed';
  if (error instanceof InvalidSignatureError || error instanceof InvalidPublicKeyError) {
    return 'invalid_keys';
  }
  const isUnknownUser =
    (error instanceof ApiError || error instanceof RefusedError) && error.code === 'unknown_user';
  return isUnknownUser ? 'unknown_user' : null;
}

async function generatePrekeys(count: number): Promise<NewPrekey[]> {
  return Promise.all(
    Array.from({ length: count }, async () => {
      const { publicKey, privateKey } = await generateEcdhKeyPair();
      return { publicKey: await exportPublicKey(publicKey), privateKey };
    }),
  );
}
