import { createServer, type Server } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { WebSocketServer } from 'ws';

const MAX_MESSAGE_BYTES = 64 * 1024;

/** Builds the HTTP and WebSocket server without listening, so tests can pick a port. */
export function createChatServer(db: DatabaseSync): Server {
  const app = express();
  app.disable('x-powered-by');

  app.get('/health', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ status: 'ok' });
    } catch (error) {
      console.error('Health check failed:', error);
      res.status(503).json({ status: 'error' });
    }
  });

  const server = createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MESSAGE_BYTES });

  // ws re-emits HTTP server errors here; index.ts handles them on the server itself.
  wss.on('error', () => undefined);
  wss.on('connection', (socket) => {
    socket.on('error', (error) => {
      console.error('WebSocket error:', error.message);
    });
    // Messaging arrives in a later part. Until then, refuse instead of silently dropping.
    socket.on('message', () => {
      socket.close(1008, 'Messaging is not implemented yet');
    });
  });

  return server;
}
