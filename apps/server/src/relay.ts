import { type IncomingMessage, STATUS_CODES } from 'node:http';
import type { Duplex } from 'node:stream';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import { type Config, LIMITS } from './config.ts';
import { isBusy } from './database.ts';
import { type Log, errorFields } from './log.ts';
import type { Metrics } from './metrics.ts';
import { RateLimiter } from './rate-limiter.ts';
import type { Pushes } from './push.ts';
import { readSession } from './session-cookie.ts';
import type { Session, SessionSummary, Store } from './store.ts';
import type { UserDirectory } from './user-directory.ts';
import { socketMessageSchema } from './validation.ts';

const HEARTBEAT_MS = 30_000;
const CLOSE_SESSION_ENDED = 4001;
const CLOSE_OUTDATED = 4002;
const CLOSE_GOING_AWAY = 1001;
const CLOSE_TRY_AGAIN = 1013;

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
  directory: UserDirectory;
  metrics: Metrics;
  pushes: Pushes;
}

/**
 * Forwards encrypted messages over WebSocket. Every message is queued in the database first
 * and deleted only when the recipient acknowledges it, whether or not they are online.
 */
export class Relay {
  readonly #store: Store;
  readonly #config: Config;
  readonly #log: Log;
  readonly #directory: UserDirectory;
  readonly #metrics: Metrics;
  readonly #pushes: Pushes;
  readonly #wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.frameBytes });
  readonly #connections = new Map<number, Set<Connection>>();
  readonly #connectLimiter: RateLimiter;
  readonly #messageLimiter: RateLimiter;
  readonly #heartbeat: NodeJS.Timeout;
  #isStopping = false;

  constructor({ store, config, log, directory, metrics, pushes }: RelayOptions) {
    this.#store = store;
    this.#config = config;
    this.#log = log;
    this.#directory = directory;
    this.#metrics = metrics;
    this.#pushes = pushes;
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
    if (this.#isStopping) {
      refuse(socket, 503);
      return;
    }
    let session: Session | undefined;
    try {
      session = this.#admit(request, socket);
    } catch (error) {
      this.#log('connection_failed', errorFields(error));
      refuse(socket, 503);
    }
    if (!session) return;
    const accepted = session;
    const isOutdated = appVersion(request) < this.#config.oldestApp;
    this.#wss.handleUpgrade(request, socket, head, (ws) => {
      if (isOutdated) {
        // Before anything is delivered, because the page could confirm what it cannot read. Browsers
        // hide the status of a refused upgrade, so the reason needs an open connection.
        this.#log('connection_refused', { reason: 'outdated' });
        ws.on('error', () => undefined);
        ws.close(CLOSE_OUTDATED, 'Outdated');
      } else this.#connect(ws, accepted);
    });
  }

  /** Returns the session if the connection is allowed, and otherwise answers with the reason. */
  #admit(request: IncomingMessage, socket: Duplex): Session | undefined {
    if (request.url?.split('?')[0] !== '/ws') {
      refuse(socket, 404);
      return undefined;
    }
    // Browsers do not apply the same-origin policy to WebSockets, so without this check any
    // website could open a connection using the visitor's cookie.
    const { origin } = request.headers;
    if (origin === undefined || !this.#config.allowedOrigins.includes(origin)) {
      this.#log('connection_refused', { reason: 'origin' });
      refuse(socket, 403);
      return undefined;
    }
    const session = readSession(request, this.#store, this.#config);
    if (!session) {
      refuse(socket, 401);
      return undefined;
    }
    const open = this.#connectionsOf(session.userId, session.deviceId).length;
    if (
      !this.#connectLimiter.allow(String(session.userId)) ||
      open >= LIMITS.connectionsPerDevice
    ) {
      refuse(socket, 429);
      return undefined;
    }
    return session;
  }

  /** A user's connections, or only those of one device. */
  #connectionsOf(userId: number, deviceId?: number): Connection[] {
    return [...(this.#connections.get(userId) ?? [])].filter(
      ({ session }) => deviceId === undefined || session.deviceId === deviceId,
    );
  }

  isDeviceConnected(userId: number, deviceId: number): boolean {
    return this.#connectionsOf(userId, deviceId).length > 0;
  }

  /** Closes the connections of devices that were removed. */
  closeDevices(userId: number, deviceIds: number[]): void {
    for (const { socket, session } of this.#connectionsOf(userId)) {
      if (deviceIds.includes(session.deviceId)) socket.close(CLOSE_SESSION_ENDED, 'Session ended');
    }
  }

  /** For what the owner of an account has to hear, on every device except the one that did it. */
  warn(userId: number, exceptDeviceId?: number): void {
    for (const { id } of this.#store.devicesOf(userId)) {
      if (id === exceptDeviceId || this.isDeviceConnected(userId, id)) continue;
      this.#pushes.notify(id, 'security');
    }
  }

  /** Tells a user's own devices that there is a new signed list. */
  reportDevices(userId: number, number: number): void {
    for (const { socket } of this.#connectionsOf(userId)) {
      if (socket.readyState === WebSocket.OPEN) reply(socket, { type: 'devices', number });
    }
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

  /** Tells a device how many one-time prekeys it has left, so that it can upload more. */
  reportPrekeys(userId: number, deviceId: number): void {
    const connections = this.#connectionsOf(userId, deviceId);
    if (connections.length === 0) return;
    const remaining = this.#store.countPrekeys(deviceId);
    for (const { socket } of connections) {
      if (socket.readyState === WebSocket.OPEN) reply(socket, { type: 'prekeys', remaining });
    }
  }

  /** How many users are connected, and with how many connections. */
  count(): { users_online: number; connections: number } {
    return { users_online: this.#connections.size, connections: this.#wss.clients.size };
  }

  /** Accepts no more connections, and asks the open ones to end. Apps connect again later. */
  stop(): void {
    this.#isStopping = true;
    clearInterval(this.#heartbeat);
    for (const socket of this.#wss.clients) socket.close(CLOSE_GOING_AWAY, 'Server stops');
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
      this.#log('connection_error', errorFields(error));
    });
    socket.on('close', () => {
      clearTimeout(expiry);
      userConnections.delete(connection);
      this.#touch(session);
      if (userConnections.size === 0) this.#connections.delete(session.userId);
      this.#log('connection_closed');
    });
    socket.on('message', (data, isBinary) => {
      this.#guard(socket, () => {
        this.#receive(connection, data, isBinary);
      });
    });

    this.#guard(socket, () => {
      this.#store.resetPushes(session.deviceId);
      reply(socket, { type: 'prekeys', remaining: this.#store.countPrekeys(session.deviceId) });
      this.#deliver(connection);
    });
  }

  /** With the reference, the app knows which message it has to try again. */
  #guard(socket: WebSocket, work: () => void, ref?: string): void {
    try {
      work();
    } catch (error) {
      this.#log('message_failed', errorFields(error));
      // After connecting again, the app sends again what was not confirmed, and so does the server.
      if (isBusy(error)) socket.close(CLOSE_TRY_AGAIN, 'Busy');
      else reply(socket, { type: 'error', ref, error: 'internal_error' });
    }
  }

  #receive(connection: Connection, data: RawData, isBinary: boolean): void {
    const { socket, session } = connection;
    // After close() is called, messages can still arrive until the other side confirms.
    if (socket.readyState !== WebSocket.OPEN) return;
    const message = isBinary ? undefined : parseSocketMessage(data);

    // Acknowledging a real message is always allowed. Otherwise a long queue could hit the rate
    // limit, and delivery would stop.
    if (
      message?.type === 'ack' &&
      // It may have expired after it was sent here. Then only its place has to become free.
      (this.#store.deleteMessage(session.deviceId, message.id) ||
        connection.unacknowledged.has(message.id))
    ) {
      for (const other of this.#connectionsOf(session.userId, session.deviceId)) {
        if (other.unacknowledged.delete(message.id)) this.#deliver(other);
      }
      return;
    }
    if (!this.#messageLimiter.allow(String(session.deviceId))) {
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
      this.#passOn(session, message.to, { type: 'typing' });
      return;
    }
    if (message.type === 'online') {
      this.#passOn(session, message.to, { type: 'online', isAsking: message.isAsking });
      return;
    }

    this.#guard(
      socket,
      () => {
        this.#send(connection, message);
      },
      message.ref,
    );
  }

  #send({ socket, session }: Connection, message: SendMessage): void {
    const { ref } = message;
    const start = performance.now();
    const recipient = this.#directory.find(session.userId, message.to);
    if (typeof recipient === 'string') {
      reply(socket, { type: 'error', ref, error: recipient });
      return;
    }
    if (this.#store.isBlockedBetween(session.userId, recipient.id)) {
      reply(socket, { type: 'error', ref, error: 'blocked' });
      return;
    }
    const { device } = message;
    if (device) {
      // Otherwise the sender could miss a new device, or write to one that was removed.
      const list = this.#store.deviceList(recipient.id)?.number ?? 0;
      if (device.list !== list) {
        reply(socket, { type: 'error', ref, error: 'devices_changed', list });
        return;
      }
    }
    const target = this.#store.findDevice(recipient.id, device?.id);
    if (!target) {
      reply(socket, { type: 'error', ref, error: 'unknown_device' });
      return;
    }
    // The sender always comes from the session. The message has no field for it.
    const queued = this.#store.queueMessage(session.userId, target.id, message.payload);
    if (!queued) {
      this.#log('queue_full');
      reply(socket, { type: 'error', ref, error: 'queue_full' });
      return;
    }
    this.#log('message_queued', { bytes: message.payload.length });
    reply(socket, { type: 'queued', ref, ...queued });
    this.#metrics.countTime('message', start);
    const connections = this.#connectionsOf(recipient.id, target.id);
    for (const connection of connections) this.#deliver(connection);
    // shortcut: a connection that broke without a word counts for up to a minute, so a push can be
    // missing then. Better once messages that nobody confirmed are pushed after it ends.
    if (connections.length === 0 && message.about) this.#pushes.notify(target.id, message.about);
  }

  /** For what is never stored. Says nothing if it fails, or this would tell whether the other user is online. */
  #passOn(session: Session, to: string, signal: Record<string, unknown>): void {
    const recipient = this.#store.findUser(to);
    if (!recipient || this.#store.isBlockedBetween(session.userId, recipient.id)) return;
    for (const { socket } of this.#connections.get(recipient.id) ?? []) {
      if (socket.readyState === WebSocket.OPEN) {
        reply(socket, { ...signal, from: session.username });
      }
    }
  }

  /** Sends waiting messages, oldest first, until too many are unacknowledged. */
  #deliver(connection: Connection): void {
    const { socket, session, unacknowledged } = connection;
    const room = LIMITS.unacknowledged - unacknowledged.size;
    if (room <= 0 || socket.readyState !== WebSocket.OPEN) return;
    for (const message of this.#store.waitingMessages(session.deviceId, connection.lastSeq, room)) {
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
      this.#log('session_touch_failed', errorFields(error));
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

/** Pages from before this rule send none. Anything unclear counts as none. */
function appVersion({ url = '' }: IncomingMessage): number {
  return Number(/\?app=(\d{1,6})$/.exec(url)?.[1] ?? 0);
}

type SendMessage = Extract<ReturnType<typeof parseSocketMessage>, { type: 'send' }>;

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
