import { type IncomingMessage, STATUS_CODES } from 'node:http';
import type { Duplex } from 'node:stream';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import { type Config, LIMITS } from './config.ts';
import type { Log } from './log.ts';
import { RateLimiter } from './rate-limiter.ts';
import { readSession } from './session-cookie.ts';
import type { Session, SessionSummary, Store } from './store.ts';
import { socketMessageSchema } from './validation.ts';

const HEARTBEAT_MS = 30_000;
const CLOSE_SESSION_ENDED = 4001;

interface Connection {
  socket: WebSocket;
  session: Session;
  /** Position of the last message sent here. */
  lastSeq: number;
  /** IDs sent here and not yet acknowledged. */
  unacknowledged: Set<string>;
  isAlive: boolean;
}

export interface RelayOptions {
  store: Store;
  config: Config;
  log: Log;
}

/**
 * Forwards encrypted messages over WebSocket. Every message is queued in the database first
 * and deleted only when the recipient acknowledges it, whether or not they are online.
 */
export class Relay {
  readonly #store: Store;
  readonly #config: Config;
  readonly #log: Log;
  readonly #wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.frameBytes });
  readonly #connections = new Map<number, Set<Connection>>();
  readonly #connectLimiter: RateLimiter;
  readonly #messageLimiter: RateLimiter;
  readonly #heartbeat: NodeJS.Timeout;

  constructor({ store, config, log }: RelayOptions) {
    this.#store = store;
    this.#config = config;
    this.#log = log;
    this.#connectLimiter = new RateLimiter(config.rateLimits.connect);
    this.#messageLimiter = new RateLimiter(config.rateLimits.socketMessage);
    this.#heartbeat = setInterval(() => {
      this.#dropDeadConnections();
    }, HEARTBEAT_MS);
    this.#heartbeat.unref();
  }

  /** Decides whether to accept a WebSocket, before the connection is upgraded. */
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on('error', () => socket.destroy());

    if (request.url !== '/ws') {
      refuse(socket, 404);
      return;
    }
    // Browsers do not apply the same-origin policy to WebSockets, so without this check any
    // website could open a connection using the visitor's cookie.
    const { origin } = request.headers;
    if (origin === undefined || !this.#config.allowedOrigins.includes(origin)) {
      this.#log('connection_refused', { reason: 'origin' });
      refuse(socket, 403);
      return;
    }
    if (!this.#connectLimiter.allow(request.socket.remoteAddress ?? 'unknown')) {
      refuse(socket, 429);
      return;
    }
    const session = readSession(request, this.#store, this.#config);
    if (!session) {
      refuse(socket, 401);
      return;
    }
    if ((this.#connections.get(session.userId)?.size ?? 0) >= LIMITS.connectionsPerUser) {
      refuse(socket, 429);
      return;
    }
    this.#wss.handleUpgrade(request, socket, head, (ws) => {
      this.#connect(ws, session);
    });
  }

  /** Closes the connections that belong to one of a user's sessions, or to all of them. */
  closeSession(userId: number, tokenHash?: string): void {
    for (const { socket, session } of this.#connections.get(userId) ?? []) {
      if (tokenHash === undefined || session.tokenHash === tokenHash) {
        socket.close(CLOSE_SESSION_ENDED, 'Session ended');
      }
    }
  }

  isConnected(userId: number, { tokenHash }: SessionSummary): boolean {
    const connections = this.#connections.get(userId) ?? [];
    return [...connections].some(({ session }) => session.tokenHash === tokenHash);
  }

  /** Tells a user's open connections that there is a new login. */
  reportLogin(userId: number, id: string): void {
    for (const { socket } of this.#connections.get(userId) ?? []) {
      if (socket.readyState === WebSocket.OPEN) reply(socket, { type: 'login', id });
    }
  }

  /** Tells a user's connections how many one-time prekeys are left, so they can upload more. */
  reportPrekeys(userId: number): void {
    const connections = this.#connections.get(userId);
    if (!connections) return;
    const remaining = this.#store.countPrekeys(userId);
    for (const { socket } of connections) {
      if (socket.readyState === WebSocket.OPEN) reply(socket, { type: 'prekeys', remaining });
    }
  }

  close(): void {
    clearInterval(this.#heartbeat);
    for (const socket of this.#wss.clients) socket.terminate();
  }

  #connect(socket: WebSocket, session: Session): void {
    const connection: Connection = {
      socket,
      session,
      lastSeq: 0,
      unacknowledged: new Set(),
      isAlive: true,
    };
    const userConnections = this.#connections.get(session.userId) ?? new Set();
    userConnections.add(connection);
    this.#connections.set(session.userId, userConnections);
    this.#log('connection_opened');

    const expiry = setTimeout(() => {
      socket.close(CLOSE_SESSION_ENDED, 'Session ended');
    }, session.expiresAt - Date.now());

    socket.on('pong', () => {
      connection.isAlive = true;
    });
    socket.on('error', (error) => {
      this.#log('connection_error', { error: error.name });
    });
    socket.on('close', () => {
      clearTimeout(expiry);
      userConnections.delete(connection);
      this.#touch(session);
      if (userConnections.size === 0) this.#connections.delete(session.userId);
      this.#log('connection_closed');
    });
    socket.on('message', (data, isBinary) => {
      try {
        this.#receive(connection, data, isBinary);
      } catch (error) {
        this.#log('message_failed', { error: error instanceof Error ? error.name : '?' });
        reply(socket, { type: 'error', error: 'internal_error' });
      }
    });

    reply(socket, { type: 'prekeys', remaining: this.#store.countPrekeys(session.userId) });
    this.#deliver(connection);
  }

  #receive(connection: Connection, data: RawData, isBinary: boolean): void {
    const { socket, session } = connection;
    // After close() is called, messages can still arrive until the other side confirms.
    if (socket.readyState !== WebSocket.OPEN) return;
    const message = isBinary ? undefined : parseSocketMessage(data);

    // Acknowledging a real message is always allowed. Otherwise a long queue could hit the rate
    // limit, and delivery would stop.
    if (message?.type === 'ack' && this.#store.deleteMessage(session.userId, message.id)) {
      for (const other of this.#connections.get(session.userId) ?? []) {
        if (other.unacknowledged.delete(message.id)) this.#deliver(other);
      }
      return;
    }
    if (!this.#messageLimiter.allow(String(session.userId))) {
      const reference = message?.type === 'send' ? { ref: message.ref } : {};
      reply(socket, { type: 'error', ...reference, error: 'rate_limited' });
      return;
    }
    if (!message) {
      reply(socket, { type: 'error', error: 'invalid_message' });
      return;
    }
    if (message.type === 'ping') {
      reply(socket, { type: 'pong' });
      return;
    }
    if (message.type === 'ack') return;
    if (message.type === 'typing') {
      this.#passOnTyping(session, message.to);
      return;
    }

    const { ref } = message;
    const recipient = this.#store.findUser(message.to);
    if (!recipient) {
      reply(socket, { type: 'error', ref, error: 'unknown_user' });
      return;
    }
    if (this.#store.isBlockedBetween(session.userId, recipient.id)) {
      reply(socket, { type: 'error', ref, error: 'blocked' });
      return;
    }
    // The sender always comes from the session. The message has no field for it.
    const id = this.#store.queueMessage(session.userId, recipient.id, message.payload);
    if (id === undefined) {
      reply(socket, { type: 'error', ref, error: 'queue_full' });
      return;
    }
    this.#log('message_queued', { bytes: message.payload.length });
    reply(socket, { type: 'queued', ref, id });
    for (const target of this.#connections.get(recipient.id) ?? []) this.#deliver(target);
  }

  /** Says nothing if it fails, or this would tell whether the other user is online. */
  #passOnTyping(session: Session, to: string): void {
    const recipient = this.#store.findUser(to);
    if (!recipient || this.#store.isBlockedBetween(session.userId, recipient.id)) return;
    for (const { socket } of this.#connections.get(recipient.id) ?? []) {
      if (socket.readyState === WebSocket.OPEN) {
        reply(socket, { type: 'typing', from: session.username });
      }
    }
  }

  /** Sends waiting messages, oldest first, until too many are unacknowledged. */
  #deliver(connection: Connection): void {
    const { socket, session, unacknowledged } = connection;
    const room = LIMITS.unacknowledged - unacknowledged.size;
    if (room <= 0 || socket.readyState !== WebSocket.OPEN) return;
    for (const message of this.#store.waitingMessages(session.userId, connection.lastSeq, room)) {
      connection.lastSeq = message.seq;
      unacknowledged.add(message.id);
      reply(socket, {
        type: 'message',
        id: message.id,
        from: message.from,
        payload: Buffer.from(message.payload).toString('base64'),
        queuedAt: message.queuedAt,
      });
    }
  }

  /** The time without use starts when the connection ends. */
  #touch(session: Session): void {
    try {
      this.#store.touchSession(session);
    } catch (error) {
      // Happens while the server shuts down. The login then ends a little earlier.
      this.#log('session_touch_failed', { error: error instanceof Error ? error.name : '?' });
    }
  }

  #dropDeadConnections(): void {
    for (const connections of this.#connections.values()) {
      for (const connection of connections) {
        if (connection.isAlive) {
          connection.isAlive = false;
          this.#touch(connection.session);
          connection.socket.ping();
        } else {
          connection.socket.terminate();
        }
      }
    }
  }
}

function parseSocketMessage(data: RawData) {
  try {
    // With ws defaults, text arrives as one Buffer.
    return socketMessageSchema.safeParse(JSON.parse((data as Buffer).toString('utf8'))).data;
  } catch {
    return undefined;
  }
}

function reply(socket: WebSocket, message: Record<string, unknown>): void {
  // A client that sends but never reads would otherwise fill the server's memory.
  if (socket.bufferedAmount > LIMITS.unreadBytes) {
    socket.terminate();
    return;
  }
  socket.send(JSON.stringify(message));
}

function refuse(socket: Duplex, status: number): void {
  socket.end(
    `HTTP/1.1 ${String(status)} ${STATUS_CODES[status] ?? ''}\r\n` +
      'Connection: close\r\nContent-Length: 0\r\n\r\n',
  );
}
