import { type Bytes, InvalidMessageError } from '@e2ee-chat/crypto';
import { toBase64 } from './encoding.ts';
import { ConnectionLostError, RefusedError } from './errors.ts';
import type { PushLabel } from './push-kinds.ts';
import { isUsername } from './username.ts';

/**
 * Goes up by one when a page of the version before could no longer handle what others send. The
 * server can then ask old pages to reload, see "oldestApp" in its config.
 */
export const APP_VERSION = 1;
/** The server closes with it if this page is too old. */
const CLOSE_OUTDATED = 4002;
const PING_INTERVAL_MS = 25_000;
const REPLY_TIMEOUT_MS = 10_000;

export interface IncomingMessage {
  id: string;
  from: string;
  payload: string;
}

type ServerMessage =
  | ({ type: 'message' } & IncomingMessage)
  | { type: 'queued'; ref: string; expiresAt?: number }
  | { type: 'pong' }
  | { type: 'typing'; from: string }
  | { type: 'online'; from: string; isAsking: boolean }
  | { type: 'prekeys'; remaining: number }
  | { type: 'login' }
  | { type: 'devices' }
  | { type: 'error'; ref?: string; error: string };

export interface ConnectionHandlers {
  onMessage: (message: IncomingMessage) => void;
  /** How many of our one-time prekeys the server has left. */
  onPrekeys: (remaining: number) => void;
  onTyping: (from: string) => void;
  /** Someone has the app open, and may want to know the same about us. */
  onOnline: (from: string, isAsking: boolean) => void;
  /** Someone logged in to this account. */
  onLogin: () => void;
  /** The list of our own devices has changed. */
  onDevices: () => void;
  onError: (error: Error) => void;
}

interface PendingSend {
  resolve: (expiresAt: number | undefined) => void;
  reject: (error: Error) => void;
}

/**
 * One WebSocket connection. It carries encrypted bytes and knows nothing about keys. It never
 * reconnects by itself: once closed, make a new one.
 */
export class Connection {
  /** Resolves when the connection has ended, for any reason. */
  readonly closed: Promise<void>;
  readonly #socket: WebSocket;
  readonly #handlers: ConnectionHandlers;
  readonly #pending = new Map<string, PendingSend>();
  #resolveClosed: () => void = () => undefined;
  #isOpen = false;
  #isOutdated = false;
  #pingTimer: ReturnType<typeof setInterval> | undefined;
  #replyTimer: ReturnType<typeof setTimeout> | undefined;

  private constructor(socket: WebSocket, handlers: ConnectionHandlers) {
    this.#socket = socket;
    this.#handlers = handlers;
    this.closed = new Promise((resolve) => (this.#resolveClosed = resolve));
    socket.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (!this.#isOpen) return;
      const message = parseServerMessage(event.data);
      if (message) this.#receive(message);
      else handlers.onError(new InvalidMessageError('The server sent something invalid'));
    });
    socket.addEventListener('close', ({ code }) => {
      this.#isOutdated = code === CLOSE_OUTDATED;
      this.close();
    });
  }

  /** Resolves once connected. Rejects if the server refuses or does not answer. */
  static async open(socket: WebSocket, handlers: ConnectionHandlers): Promise<Connection> {
    const connection = new Connection(socket, handlers);
    try {
      await new Promise<void>((resolve, reject) => {
        const fail = () => {
          reject(new ConnectionLostError('Could not connect'));
        };
        connection.#replyTimer = setTimeout(fail, REPLY_TIMEOUT_MS);
        socket.addEventListener('open', () => {
          connection.#isOpen = true;
          resolve();
        });
        socket.addEventListener('error', fail);
        socket.addEventListener('close', fail);
      });
    } catch (error) {
      connection.close();
      throw error;
    }
    clearTimeout(connection.#replyTimer);
    connection.#replyTimer = undefined;
    connection.#pingTimer = setInterval(() => {
      connection.checkAlive();
    }, PING_INTERVAL_MS);
    return connection;
  }

  get isOpen(): boolean {
    return this.#isOpen;
  }

  /** Whether it ended because the server has a newer app than this page. */
  get isOutdated(): boolean {
    return this.#isOutdated;
  }

  /**
   * Sends encrypted bytes and resolves once the server has saved them, with the time until which it
   * keeps them. If this throws ConnectionLostError, the server may or may not have them.
   */
  async send(
    to: string,
    payload: Bytes,
    /** Which device it is for, and the number of the list that names it. */
    device?: { id: string; list: number },
    /** Tells the server what a push would be for. */
    about?: PushLabel,
  ): Promise<number | undefined> {
    if (!this.#isOpen) throw new ConnectionLostError('Not connected');
    const ref = crypto.randomUUID();
    const timer = setTimeout(() => {
      this.close();
    }, REPLY_TIMEOUT_MS);
    try {
      return await new Promise((resolve, reject) => {
        this.#pending.set(ref, { resolve, reject });
        this.#write({ type: 'send', ref, to, payload: toBase64(payload), device, about });
      });
    } finally {
      clearTimeout(timer);
      this.#pending.delete(ref);
    }
  }

  /** Tells the server that a message is stored here, so it can delete its copy. */
  acknowledge(id: string): void {
    if (this.#isOpen) this.#write({ type: 'ack', id });
  }

  /** Tells someone that we are writing to them. The server only passes it on. */
  sendTyping(to: string): void {
    if (this.#isOpen) this.#write({ type: 'typing', to });
  }

  /** Tells someone that the app is open, and can ask for the same. Passed on like "typing". */
  sendOnline(to: string, isAsking: boolean): void {
    if (this.#isOpen) this.#write({ type: 'online', to, isAsking });
  }

  /** Asks the server for an answer, and closes if none comes. */
  checkAlive(): void {
    if (!this.#isOpen) return;
    this.#write({ type: 'ping' });
    this.#replyTimer ??= setTimeout(() => {
      this.close();
    }, REPLY_TIMEOUT_MS);
  }

  /** Ends the connection at once, without waiting for a server that may be gone. */
  close(): void {
    this.#isOpen = false;
    clearInterval(this.#pingTimer);
    clearTimeout(this.#replyTimer);
    this.#socket.close();
    for (const { reject } of this.#pending.values()) {
      reject(new ConnectionLostError('The connection closed before the server answered'));
    }
    this.#resolveClosed();
  }

  #write(message: object): void {
    this.#socket.send(JSON.stringify(message));
  }

  #receive(message: ServerMessage): void {
    // Any message shows that the server is still there.
    clearTimeout(this.#replyTimer);
    this.#replyTimer = undefined;
    switch (message.type) {
      case 'message':
        this.#handlers.onMessage(message);
        break;
      case 'queued':
        this.#pending.get(message.ref)?.resolve(message.expiresAt);
        break;
      case 'pong':
        break;
      case 'typing':
        this.#handlers.onTyping(message.from);
        break;
      case 'online':
        this.#handlers.onOnline(message.from, message.isAsking);
        break;
      case 'prekeys':
        this.#handlers.onPrekeys(message.remaining);
        break;
      case 'login':
        this.#handlers.onLogin();
        break;
      case 'devices':
        this.#handlers.onDevices();
        break;
      case 'error': {
        const error = new RefusedError(message.error);
        const pending = message.ref === undefined ? undefined : this.#pending.get(message.ref);
        if (pending) pending.reject(error);
        else this.#handlers.onError(error);
      }
    }
  }
}

/** Checks a message from the server, which is not trusted. Returns undefined if it is not valid. */
export function parseServerMessage(data: unknown): ServerMessage | undefined {
  let value: unknown;
  try {
    value = JSON.parse(String(data));
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const { type, id, from, payload, ref, remaining, error, expiresAt, isAsking } = value as Record<
    string,
    unknown
  >;
  switch (type) {
    case 'message':
      // The name is shown to the user, so it must not be free text.
      if (typeof from !== 'string' || !isUsername(from)) return undefined;
      if (typeof id !== 'string' || typeof payload !== 'string') return undefined;
      return { type, id, from, payload };
    case 'queued':
      if (typeof ref !== 'string') return undefined;
      return typeof expiresAt === 'number' ? { type, ref, expiresAt } : { type, ref };
    case 'pong':
    case 'login':
    case 'devices':
      return { type };
    case 'typing':
      return typeof from === 'string' && isUsername(from) ? { type, from } : undefined;
    case 'online':
      if (typeof from !== 'string' || !isUsername(from)) return undefined;
      return typeof isAsking === 'boolean' ? { type, from, isAsking } : undefined;
    case 'prekeys':
      return typeof remaining === 'number' ? { type, remaining } : undefined;
    case 'error':
      if (typeof error !== 'string') return undefined;
      return typeof ref === 'string' ? { type, ref, error } : { type, error };
    default:
      return undefined;
  }
}
