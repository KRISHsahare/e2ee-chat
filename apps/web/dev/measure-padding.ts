/**
 * Measures what padding costs: time to encrypt and decrypt, and bytes on the way to the server.
 * Takes some seconds, and needs no server.
 *
 *   npm run measure-padding -w @e2ee-chat/web
 */
import { cpus } from 'node:os';
import {
  type Bytes,
  acceptRatchet,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  openMessage,
  deriveSharedSecret,
  sealMessage,
  startRatchet,
} from '@e2ee-chat/crypto';
import { type Content, decodeContent, encodeContent } from '../src/client/content.ts';
import { toBase64 } from '../src/client/encoding.ts';

const ROUNDS = 400;

async function identity() {
  const [ecdh, signing] = await Promise.all([generateEcdhKeyPair(), generateSigningKeyPair()]);
  const raw = async (key: CryptoKey): Promise<Bytes> =>
    new Uint8Array(await crypto.subtle.exportKey('raw', key));
  return { identityKey: await raw(ecdh.publicKey), signingKey: await raw(signing.publicKey) };
}

const sessionId: Bytes = crypto.getRandomValues(new Uint8Array(16));
const names = { senderId: 'alice', recipientId: 'bob' };
const context = { ...names, sender: await identity(), recipient: await identity() };
const prekey = await generateEcdhKeyPair();
const publicKey: Bytes = new Uint8Array(await crypto.subtle.exportKey('raw', prekey.publicKey));
const [ours, theirs] = await Promise.all([generateEcdhKeyPair(), generateEcdhKeyPair()]);
const secret = await deriveSharedSecret(ours.privateKey, theirs.publicKey);
const alice = await startRatchet(secret, publicKey);
const bob = await acceptRatchet(secret, { publicKey, privateKey: prekey.privateKey });

const seal = async (json: string) =>
  (await sealMessage(alice, context, { type: 'session', sessionId }, json)).message;

/** What goes over the connection, as in connection.ts. */
const frameBytes = (payload: Bytes) =>
  JSON.stringify({
    type: 'send',
    ref: crypto.randomUUID(),
    to: 'bob',
    payload: toBase64(payload),
  }).length;

const median = (values: number[]) =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** The whole way of one message, without the network and the database. */
async function time(content: Content, encode: (content: Content) => string): Promise<number> {
  const times: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const start = performance.now();
    const { text } = await openMessage(bob, context, await seal(encode(content)));
    decodeContent(text);
    times.push(performance.now() - start);
  }
  return median(times);
}

const plain = (content: Content) => JSON.stringify(content);
const text = (length: number): Content => ({ type: 'text', text: 'x'.repeat(length) });
const receipt = (type: 'receipt' | 'read'): Content => ({ type, ids: ['0'.repeat(32)] });
const samples: [string, Content][] = [
  ['Empty text', text(0)],
  ['Text of 3 letters', text(3)],
  ['Text of 50 letters', text(50)],
  ['Text of 487 letters', text(487)],
  ['Text of 488 letters', text(488)],
  ['Text of 5,000 letters', text(5000)],
  ['Longest text', text(30_975)],
  ['"Delivered"', receipt('receipt')],
  ['"Read"', receipt('read')],
];

console.log(
  `Node ${process.version}, ${cpus()[0]?.model.trim() ?? ''}, median of ${String(ROUNDS)}`,
);
// The first rounds are slower for both, and would count against whichever comes first.
await time(text(50), plain);
await time(text(50), encodeContent);
const rows = [];
for (const [name, content] of samples) {
  const before = frameBytes(await seal(plain(content)));
  const after = frameBytes(await seal(encodeContent(content)));
  rows.push({
    message: name,
    'bytes before': before,
    'bytes now': after,
    more: `${(after / before).toFixed(2)}x`,
    'ms before': (await time(content, plain)).toFixed(3),
    'ms now': (await time(content, encodeContent)).toFixed(3),
  });
}
console.table(rows);

const start = performance.now();
for (let round = 0; round < 10_000; round++) encodeContent(text(50));
console.log(
  `Padding alone: ${((performance.now() - start) / 10).toFixed(2)} µs for one short text`,
);
