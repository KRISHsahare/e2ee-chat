import {
  DecryptionError,
  InvalidMessageError,
  InvalidPublicKeyError,
  InvalidSignatureError,
  type SessionReference,
  acceptHandshake,
  createSignedIdentity,
  deriveEncryptionKey,
  exportPublicKey,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  openMessage,
  readUnverifiedHeader,
  sealMessage,
  sessionIdFor,
  sign,
  startHandshake,
} from '@e2ee-chat/crypto';
import { Api } from './api.ts';
import { Connection, type IncomingMessage } from './connection.ts';
import { fromBase64, fromHex, toHex } from './encoding.ts';
import { ApiError, IdentityChangedError, SendError, UnknownSessionError } from './errors.ts';
import {
  type Account,
  type ChatMessage,
  KeyStore,
  type NewPrekey,
  type OneTimePrekey,
  type Session,
  checkIdentity,
} from './key-store.ts';

const SIGNED_PREKEY_ID = 1;
/** The server's limit for one encrypted message, from docs/API.md. */
const MAX_PAYLOAD_BYTES = 32 * 1024;

/** Problems with the message itself. Trying again would fail in the same way. */
const PERMANENT_ERRORS = [
  DecryptionError,
  IdentityChangedError,
  InvalidMessageError,
  InvalidPublicKeyError,
  InvalidSignatureError,
  UnknownSessionError,
];

export interface ChatClientOptions {
  username: string;
  /** For example "https://chat.example", without a slash at the end. */
  serverUrl: string;
  /** Called once for each new message, after it has been saved. */
  onMessage?: (message: ChatMessage) => void;
  /** Called for problems that no method call reports, such as a message that cannot be read. */
  onError?: (error: Error) => void;
  /** How many one-time prekeys to keep on the server, and when to upload more. At most 100. */
  prekeys?: { full: number; low: number };
  /** Replaced in tests, because Node.js does not handle cookies. */
  fetch?: typeof fetch;
  createSocket?: (url: string) => WebSocket;
}

/**
 * One user on one device. It creates and stores keys, starts encrypted sessions, and sends and
 * receives messages. The protocol is described in docs/PROTOCOL.md.
 */
export class ChatClient {
  readonly username: string;
  readonly #options: ChatClientOptions;
  readonly #prekeyLevels: { full: number; low: number };
  readonly #api: Api;
  readonly #store: KeyStore;
  #connection: Connection | undefined;
  /** Our best guess of how many one-time prekeys the server has left. */
  #prekeysOnServer = 0;
  #lastTask: Promise<unknown> = Promise.resolve();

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
    await this.#refillPrekeys();
  }

  /** Connects, and starts receiving messages, including any that arrived while offline. */
  async connect(): Promise<void> {
    const url = `${this.#options.serverUrl.replace(/^http/, 'ws')}/ws`;
    const socket = this.#options.createSocket?.(url) ?? new WebSocket(url);
    this.#connection = await Connection.open(socket, {
      onMessage: (message) => {
        void this.#oneAtATime(() => this.#receive(message));
      },
      onError: (error) => {
        this.#options.onError?.(error);
      },
    });
  }

  /**
   * Encrypts and sends a message, starting a session first if needed. Resolves once the server
   * has saved it. If this throws, the message may still arrive.
   */
  async send(to: string, text: string): Promise<ChatMessage> {
    if (to === this.username) throw new SendError('You cannot message yourself');
    // Messages must be handed to the socket in order, but can be confirmed at the same time.
    const { message, confirmed } = await this.#oneAtATime(async () => {
      if (!this.#connection?.isOpen) throw new SendError('Not connected');
      const session = (await this.#store.sendingSession(to)) ?? (await this.#startSession(to));
      const recipient = await this.#store.contact(to);
      if (!recipient) throw new UnknownSessionError(`No identity is saved for ${to}`);
      const { identity } = await this.#account();
      const reference: SessionReference = session.handshake
        ? { type: 'handshake', handshake: session.handshake }
        : { type: 'session', sessionId: fromHex(session.id) };
      const payload = await sealMessage(
        session.messageKey,
        { senderId: this.username, recipientId: to, sender: identity, recipient },
        reference,
        text,
      );
      if (payload.length > MAX_PAYLOAD_BYTES) throw new SendError('The message is too long');
      const { messageId, sentAt } = readUnverifiedHeader(payload);
      return {
        message: { peer: to, id: toHex(messageId), direction: 'sent' as const, text, sentAt },
        confirmed: this.#connection.send(to, payload),
      };
    });
    await confirmed;
    await this.#store.saveSent(message);
    return message;
  }

  /** The saved conversation with one user. */
  async messages(peer: string): Promise<ChatMessage[]> {
    return this.#store.messages(peer);
  }

  /** Disconnects after finishing the messages already received. */
  async close(): Promise<void> {
    this.#connection?.close();
    await this.#lastTask;
    this.#store.close();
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
    checkIdentity(peer, await this.#store.contact(peer), bundle.identity);
    const { secret, sessionId, handshake } = await startHandshake(await this.#account(), bundle);
    const session: Session = {
      peer,
      id: toHex(sessionId),
      messageKey: await deriveEncryptionKey(secret, 'messageEncryption'),
      handshake,
    };
    // Saved before anything is sent, so we can always read the reply.
    await this.#store.saveNewSession(session, bundle.identity);
    return session;
  }

  /** Decrypts, saves and then acknowledges one message. Never throws. */
  async #receive({ id, from, payload }: IncomingMessage): Promise<void> {
    try {
      const { message, isNew, usedPrekey } = await this.#openAndSave(from, payload);
      this.#connection?.acknowledge(id);
      if (!isNew) return;
      this.#options.onMessage?.(message);
      if (usedPrekey) {
        this.#prekeysOnServer = Math.max(0, this.#prekeysOnServer - 1);
        await this.#refillPrekeys();
      }
    } catch (error) {
      // A message that can never be read is dropped, or it would block the queue for good.
      // After other errors, such as a full disk, the server keeps it and sends it again.
      if (PERMANENT_ERRORS.some((type) => error instanceof type)) {
        this.#connection?.acknowledge(id);
      }
      this.#options.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
  }

  async #openAndSave(from: string, encodedPayload: string) {
    const payload = fromBase64(encodedPayload);
    const { session: reference } = readUnverifiedHeader(payload);
    const handshake = reference.type === 'handshake' ? reference.handshake : null;
    const sessionId = toHex(
      reference.type === 'handshake'
        ? await sessionIdFor(reference.handshake.ephemeralKey)
        : reference.sessionId,
    );
    const known = await this.#store.findKeys(from, sessionId, handshake?.oneTimePrekeyId ?? null);
    const account = await this.#account();

    let { messageKey } = known.session ?? {};
    let sender = known.identity;
    if (!messageKey) {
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
      messageKey = await deriveEncryptionKey(secret, 'messageEncryption');
      sender = handshake.identity;
    }
    if (!sender) throw new UnknownSessionError(`No identity is saved for ${from}`);

    const { header, text } = await openMessage(
      messageKey,
      { senderId: from, recipientId: this.username, sender, recipient: account.identity },
      payload,
    );
    const message: ChatMessage = {
      peer: from,
      id: toHex(header.messageId),
      direction: 'received',
      text,
      sentAt: header.sentAt,
    };
    // The sender has the session, so our own messages no longer need the handshake.
    const session: Session = { peer: from, id: sessionId, messageKey, handshake: null };
    const usedPrekeyId = known.session ? null : (handshake?.oneTimePrekeyId ?? null);
    const isNew = await this.#store.saveReceived(message, session, sender, usedPrekeyId);
    return { message, isNew, usedPrekey: usedPrekeyId !== null };
  }

  /** Runs tasks that read and change sessions in order, never overlapping. */
  #oneAtATime<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#lastTask.then(task);
    this.#lastTask = result.catch(() => undefined);
    return result;
  }
}

async function generatePrekeys(count: number): Promise<NewPrekey[]> {
  return Promise.all(
    Array.from({ length: count }, async () => {
      const { publicKey, privateKey } = await generateEcdhKeyPair();
      return { publicKey: await exportPublicKey(publicKey), privateKey };
    }),
  );
}
