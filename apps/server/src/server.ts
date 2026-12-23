import { createServer, type Server } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { type Config, DEFAULT_CONFIG } from './config.ts';
import { createHttpApi } from './http-api.ts';
import { type Log, consoleLog } from './log.ts';
import { Relay } from './relay.ts';
import { isSecure } from './session-cookie.ts';
import { Store } from './store.ts';

export interface ChatServer {
  /** The HTTP server, not yet listening. */
  http: Server;
  /** Stops accepting connections and drops the open ones. */
  close: () => void;
}

export interface ChatServerOptions {
  db: DatabaseSync;
  config?: Partial<Config>;
  log?: Log;
  /** Folder with the built web page, if this server should host it. */
  webRoot?: string;
}

/** Connects the HTTP API and the WebSocket relay to one server. */
export function createChatServer({
  db,
  config,
  log = consoleLog,
  webRoot,
}: ChatServerOptions): ChatServer {
  const fullConfig = { ...DEFAULT_CONFIG, ...config };
  isSecure(fullConfig); // Fails at startup instead of at the first login.
  const store = new Store(db);
  const relay = new Relay({ store, config: fullConfig, log });
  const http = createServer(
    createHttpApi({
      store,
      config: fullConfig,
      log,
      webRoot,
      onLogout: (session) => {
        relay.closeSession(session);
      },
      onPrekeyRequested: (userId) => {
        relay.reportPrekeys(userId);
      },
    }),
  );
  http.on('upgrade', (request, socket, head) => {
    relay.handleUpgrade(request, socket, head);
  });

  return {
    http,
    close: () => {
      relay.close();
      http.close();
      http.closeAllConnections();
    },
  };
}
