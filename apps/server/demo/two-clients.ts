/**
 * Two scripted clients exchange encrypted messages through a real server, and the database is
 * printed while a message is waiting. Run: npm run demo:server
 */
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  type Bytes,
  deriveEncryptionKey,
  deriveSharedSecret,
  importEcdhPublicKey,
  openMessage,
  sealMessage,
} from '@e2ee-chat/crypto';
import { openDatabase } from '../src/database.ts';
import { createChatServer } from '../src/server.ts';
import { Client, fromBase64 } from '../test/client.ts';

const TEXT = 'Hi Bob! Lunch at noon?';
const REPLY = 'Yes, see you there!';

function printTable(db: DatabaseSync, table: string): void {
  const rows = db.prepare(`SELECT * FROM ${table}`).all();
  console.log(`\n  ${table}: ${String(rows.length)} row(s)`);
  for (const row of rows) {
    for (const [column, value] of Object.entries(row)) {
      const text =
        value instanceof Uint8Array
          ? `<${String(value.length)} bytes> ${Buffer.from(value).toString('hex')}`
          : String(value);
      console.log(`    ${column.padEnd(24)} ${text}`);
    }
    console.log('');
  }
}

/** Part 4 will use the prekeys. For now both sides use their long-term identity keys. */
async function messageKey(client: Client, peerIdentityKey: string): Promise<CryptoKey> {
  const peerKey = await importEcdhPublicKey(fromBase64(peerIdentityKey));
  const secret = await deriveSharedSecret(client.identityPrivateKey, peerKey);
  return deriveEncryptionKey(secret, 'messageEncryption');
}

const folder = mkdtempSync(join(tmpdir(), 'e2ee-chat-'));
const databasePath = join(folder, 'chat.db');
const db = openDatabase(databasePath);
const server = createChatServer({ db });
const fileContains = (bytes: Uint8Array) => readFileSync(databasePath).includes(Buffer.from(bytes));

try {
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  const address = `127.0.0.1:${String((server.http.address() as AddressInfo).port)}`;

  console.log('\n1. Alice and Bob register and log in. Bob stays offline.\n');
  const alice = await Client.start(address, 'alice', 2);
  const bob = await Client.start(address, 'bob', 2);
  await alice.connect();

  console.log("\n2. Alice fetches Bob's public keys and sends him an encrypted message.\n");
  const aliceKey = await messageKey(alice, (await alice.fetchBundle('bob')).identityKey);
  const sealed: Bytes = await sealMessage(
    aliceKey,
    { senderId: 'alice', recipientId: 'bob' },
    TEXT,
  );
  await alice.send('bob', sealed);

  console.log('\n3. Everything in the database while the message is queued:');
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string }[];
  for (const { name } of tables) printTable(db, name);
  const plaintextFound = fileContains(Buffer.from(TEXT));
  const ciphertextFound = fileContains(sealed.slice(-32));
  console.log(`  Database file contains the plaintext:  ${String(plaintextFound)}`);
  console.log(`  Database file contains the ciphertext: ${String(ciphertextFound)}`);

  console.log('\n4. Bob connects, decrypts, acknowledges and replies.\n');
  await bob.connect();
  const bobKey = await messageKey(bob, (await bob.fetchBundle('alice')).identityKey);
  const received = await bob.next();
  const opened = await openMessage(
    bobKey,
    { senderId: received.from ?? '', recipientId: 'bob' },
    fromBase64(received.payload ?? ''),
  );
  bob.ack(received);
  await bob.send(
    'alice',
    await sealMessage(bobKey, { senderId: 'bob', recipientId: 'alice' }, REPLY),
  );
  const reply = await alice.next();
  const openedReply = await openMessage(
    aliceKey,
    { senderId: reply.from ?? '', recipientId: 'alice' },
    fromBase64(reply.payload ?? ''),
  );
  alice.ack(reply);
  await Promise.all([alice.settle(), bob.settle()]);
  console.log(`\n  Bob read:   ${opened.text}`);
  console.log(`  Alice read: ${openedReply.text}`);

  console.log('\n5. After both acknowledge:');
  printTable(db, 'messages');
  const leftover = fileContains(sealed.slice(-32));
  console.log(`  Database file contains the ciphertext: ${String(leftover)}\n`);

  if (opened.text !== TEXT || openedReply.text !== REPLY) throw new Error('Wrong text');
  if (plaintextFound || !ciphertextFound || leftover) throw new Error('Unexpected file contents');
} finally {
  server.close();
  db.close();
  rmSync(folder, { recursive: true });
}
