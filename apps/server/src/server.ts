import { createServer, type Server } from 'node:http';
import { statfsSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { type Config, DEFAULT_CONFIG } from './config.ts';
import { FileStore } from './file-store.ts';
import { createHttpApi } from './http-api.ts';
import { type Log, consoleLog, errorFields } from './log.ts';
import { Metrics } from './metrics.ts';
import { Pushes } from './push.ts';
import { Relay } from './relay.ts';
import { isSecure } from './session-cookie.ts';
import { Store } from './store.ts';
import { UserDirectory } from './user-directory.ts';

const CLEANUP_INTERVAL_MS = 60 * 60_000;
/** Docker waits 10 seconds before it kills a container. */
const SHUTDOWN_MS = 5000;

export interface ChatServer {
  /** The HTTP server, not yet listening. */
  http: Server;
  /** Numbers about the whole server, in the text format of Prometheus. */
  metrics: () => string;
  /** Lets running requests end and tells connected apps, then resolves. Takes at most 5 seconds. */
  shutdown: () => Promise<void>;
  /** Stops at once, and drops everything that is open. */
  close: () => void;
}

export interface ChatServerOptions {
  db: DatabaseSync;
  config?: Partial<Config>;
  log?: Log;
  /** Folder for encrypted files. Without it, the server does not accept any. */
  filesPath?: string;
  /** Folder with the built web page, if this server should host it. */
  webRoot?: string;
  /** Contacts the push services. Tests put something else in its place. */
  sendPush?: typeof fetch;
}

/** Connects the HTTP API and the WebSocket relay to one server. */
export function createChatServer({
  db,
  config,
  log: writeLog = consoleLog,
  filesPath,
  webRoot,
  sendPush = fetch,
}: ChatServerOptions): ChatServer {
  const fullConfig = { ...DEFAULT_CONFIG, ...config };
  isSecure(fullConfig); // Fails at startup instead of at the first login.
  // shortcut: a call reaches one device of a user, so CALLS and linking exclude each other until the
  // devices agree on who answers.
  if (fullConfig.relay && fullConfig.devicesPerUser > 1) {
    throw new Error('CALLS cannot be on together with linked devices');
  }
  const metrics = new Metrics();
  const log = metrics.countEvents(writeLog);
  const store = new Store(db, fullConfig);
  const directory = new UserDirectory(store, fullConfig.rateLimits.unknownName);
  const files = filesPath === undefined ? undefined : new FileStore(filesPath, store, fullConfig);
  const pushes = new Pushes(store, fullConfig, log, sendPush);
  const relay = new Relay({ store, config: fullConfig, log, directory, metrics, pushes });
  const http = createServer(
    createHttpApi({
      store,
      config: fullConfig,
      log,
      webRoot,
      relay,
      directory,
      metrics,
      files,
      pushKey: pushes.publicKey,
    }),
  );
  http.on('upgrade', (request, socket, head) => {
    relay.handleUpgrade(request, socket, head);
  });

  let cleanupTimer: NodeJS.Timeout;
  const cleanUp = () => {
    let hasMore = false;
    try {
      const deleted = store.deleteExpired(fullConfig.sessionIdleMs);
      ({ hasMore } = deleted);
      if (deleted.messages > 0) log('messages_expired', { count: deleted.messages });
      const old = files?.deleteExpired();
      if (old && old.files > 0) log('files_expired', { count: old.files });
      hasMore ||= old?.hasMore ?? false;
    } catch (error) {
      log('cleanup_failed', errorFields(error));
    }
    // In small steps, so that other work can happen in between.
    cleanupTimer = setTimeout(cleanUp, hasMore ? 10 : CLEANUP_INTERVAL_MS);
    cleanupTimer.unref();
  };
  cleanUp();

  const close = () => {
    clearTimeout(cleanupTimer);
    metrics.stop();
    relay.close();
    http.close();
    http.closeAllConnections();
  };
  return {
    http,
    metrics: () =>
      metrics.render({
        ...relay.count(),
        ...store.countAll(),
        database_bytes: store.usedBytes(),
        database_limit_bytes: fullConfig.maxDatabaseBytes,
        files_limit_bytes: fullConfig.maxFilesBytes,
        ...(filesPath === undefined ? {} : { disk_free_bytes: freeBytes(filesPath) }),
      }),
    shutdown: async () => {
      log('server_stopping');
      relay.stop();
      const timer = setTimeout(close, SHUTDOWN_MS);
      await new Promise((resolve) => http.close(resolve));
      clearTimeout(timer);
      close();
    },
    close,
  };
}

/** What programs without special rights can still write to the disk that has this folder. */
function freeBytes(folder: string): number {
  const { bavail, bsize } = statfsSync(folder);
  return bavail * bsize;
}
