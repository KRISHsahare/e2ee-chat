import type { Bytes } from '@e2ee-chat/crypto';
import { toBase64 } from './encoding.ts';
import { SendError } from './errors.ts';

const CONFIRM_TIMEOUT_MS = 10_000;

export interface IncomingMessage {
  id: string;
  from: string;
  payload: string;
}

type ServerMessage =
  | ({ type: 'message' } & IncomingMessage)
  | { type: 'queued'; ref: string }
  | { type: 'error'; ref?: string; error: string };

export interface ConnectionHandlers {
  onMessage: (message: IncomingMessage) => void;
  onError: (error: Error) => void;
}

interface PendingSend {
  resolve: () => void;
  reject: (error: Error) => void;
}

/** The WebSocket to the server. It carries encrypted bytes and knows nothing about keys. */
export class Connection {
  readonly #socket: WebSocket;
  readonly #handlers: ConnectionHandlers;
  readonly #pending = new Map<string, PendingSend>();

  private constructor(socket: WebSocket, handlers: ConnectionHandlers) {
    this.#socket = socket;
    this.#handlers = handlers;
    socket.addEventListener('message', (event: MessageEvent<string>) => {
      this.#receive(JSON.parse(event.data) as ServerMessage);
    });
    socket.addEventListener('close', () => {
      for (const { reject } of this.#pending.values()) {
        reject(new SendError('The connection closed before the server confirmed the message'));
      }
    });
  }

  /** Resolves once connected, and rejects if the server refuses. */
  static async open(socket: WebSocket, handlers: ConnectionHandlers): Promise<Connection> {
    // Created before the socket opens, so no early message is missed.
    const connection = new Connection(socket, handlers);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => {
        resolve();
      });
      socket.addEventListener('error', () => {
        reject(new Error('Could not connect'));
      });
    });
    return connection;
  }

  get isOpen(): boolean {
    return this.#socket.readyState === WebSocket.OPEN;
  }

  /** Sends encrypted bytes. Resolves once the server has saved them. */
  async send(to: string, payload: Bytes): Promise<void> {
    const ref = crypto.randomUUID();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        this.#pending.set(ref, { resolve, reject });
        // Some refusals, such as rate limits, do not say which message they are about.
        timer = setTimeout(() => {
          reject(new SendError('The server did not confirm the message'));
        }, CONFIRM_TIMEOUT_MS);
        this.#socket.send(JSON.stringify({ type: 'send', ref, to, payload: toBase64(payload) }));
      });
    } finally {
      clearTimeout(timer);
      this.#pending.delete(ref);
    }
  }

  /** Tells the server that a message is stored here, so it can delete its copy. */
  acknowledge(id: string): void {
    if (this.isOpen) this.#socket.send(JSON.stringify({ type: 'ack', id }));
  }

  close(): void {
    this.#socket.close();
  }

  #receive(message: ServerMessage): void {
    if (message.type === 'message') {
      this.#handlers.onMessage(message);
    } else if (message.type === 'queued') {
      this.#pending.get(message.ref)?.resolve();
    } else {
      const error = new SendError(`The server refused a message: ${message.error}`);
      const pending = message.ref === undefined ? undefined : this.#pending.get(message.ref);
      if (pending) pending.reject(error);
      else this.#handlers.onError(error);
    }
  }
}
