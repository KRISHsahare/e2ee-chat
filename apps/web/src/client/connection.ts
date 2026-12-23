import type { Bytes } from '@e2ee-chat/crypto';
import { toBase64 } from './encoding.ts';
import { ConnectionLostError, RefusedError } from './errors.ts';

const PING_INTERVAL_MS = 25_000;
const REPLY_TIMEOUT_MS = 10_000;

export interface IncomingMessage {
  id: string;
  from: string;
  payload: string;
}

type ServerMessage =
  | ({ type: 'message' } & IncomingMessage)
  | { type: 'queued'; ref: string }
  | { type: 'pong' }
  | { type: 'error'; ref?: string; error: string };

export interface ConnectionHandlers {
  onMessage: (message: IncomingMessage) => void;
  onError: (error: Error) => void;
}

interface PendingSend {
  resolve: () => void;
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
  #pingTimer: ReturnType<typeof setInterval> | undefined;
  #replyTimer: ReturnType<typeof setTimeout> | undefined;

  private constructor(socket: WebSocket, handlers: ConnectionHandlers) {
    this.#socket = socket;
    this.#handlers = handlers;
    this.closed = new Promise((resolve) => (this.#resolveClosed = resolve));
    socket.addEventListener('message', (event: MessageEvent<string>) => {
      if (this.#isOpen) this.#receive(JSON.parse(event.data) as ServerMessage);
    });
    socket.addEventListener('close', () => {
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

  /**
   * Sends encrypted bytes and resolves once the server has saved them. If this throws
   * ConnectionLostError, the server may or may not have them.
   */
  async send(to: string, payload: Bytes): Promise<void> {
    if (!this.#isOpen) throw new ConnectionLostError('Not connected');
    const ref = crypto.randomUUID();
    const timer = setTimeout(() => {
      this.close();
    }, REPLY_TIMEOUT_MS);
    try {
      await new Promise<void>((resolve, reject) => {
        this.#pending.set(ref, { resolve, reject });
        this.#write({ type: 'send', ref, to, payload: toBase64(payload) });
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
        this.#pending.get(message.ref)?.resolve();
        break;
      case 'pong':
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
