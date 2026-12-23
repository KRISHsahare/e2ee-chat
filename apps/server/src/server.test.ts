import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { openDatabase } from './database.ts';
import { createChatServer } from './server.ts';

let db: DatabaseSync;
let server: Server;
let address: string;

beforeEach(async () => {
  db = openDatabase(':memory:');
  server = createChatServer(db);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  address = `127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterEach(() => {
  server.close();
  server.closeAllConnections();
  if (db.isOpen) db.close();
});

it('reports healthy when the database works', async () => {
  const response = await fetch(`http://${address}/health`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});

it('reports unhealthy when the database is closed', async () => {
  db.close();
  const response = await fetch(`http://${address}/health`);
  expect(response.status).toBe(503);
});

it('accepts WebSocket connections but refuses messages for now', async () => {
  const socket = new WebSocket(`ws://${address}/ws`);
  await once(socket, 'open');
  const closed = once(socket, 'close');
  socket.send('hello');
  const [code] = (await closed) as [number];
  expect(code).toBe(1008);
});
