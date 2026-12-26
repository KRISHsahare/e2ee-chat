/**
 * A second receiver and sender, written from docs/PROTOCOL.md and docs/MESSAGE_FORMAT.md. It uses
 * the older crypto functions of Node.js and nothing from packages/crypto. If both understand each
 * other, the documents describe what the code really does.
 */
import {
  type ECDH,
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHash,
  createHmac,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';
import {
  acceptHandshake,
  acceptRatchet,
  createSignedIdentity,
  exportPublicKey,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  openMessage,
  sealMessage,
  signPrekey,
  startHandshake,
  startRatchet,
} from '@e2ee-chat/crypto';
import { expect, it } from 'vitest';

const TAG_BYTES = 16;
const uint32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
const uint64 = (value: number) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(value));
  return bytes;
};
const plain = (bytes: Uint8Array) => new Uint8Array(bytes);

const newKey = () => {
  const key = createECDH('prime256v1');
  key.generateKeys();
  return key;
};
const hkdf = (secret: Buffer, salt: Buffer, label: string) =>
  Buffer.from(hkdfSync('sha256', secret, salt, label, 32));
const hmac = (key: Buffer, input: number) =>
  createHmac('sha256', key).update(Buffer.of(input)).digest();
const labelled = (label: string, data: Buffer) => Buffer.concat([Buffer.from(`${label}\0`), data]);

const firstRoot = (results: Buffer[]) =>
  hkdf(Buffer.concat(results), Buffer.alloc(0), 'e2ee-chat/v3/ratchet/initial-root-key');
const step = (root: Buffer, result: Buffer) => ({
  root: hkdf(result, root, 'e2ee-chat/v3/ratchet/root-key'),
  chain: hkdf(result, root, 'e2ee-chat/v3/ratchet/chain-key'),
});

/** An identity whose private halves only this file has. */
function newIdentity() {
  const identity = newKey();
  const signing = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { x = '', y = '' } = signing.publicKey.export({ format: 'jwk' });
  const signingKey = Buffer.concat([
    Buffer.of(4),
    Buffer.from(x, 'base64url'),
    Buffer.from(y, 'base64url'),
  ]);
  const signFor = (label: string, data: Buffer) =>
    sign('sha256', labelled(label, data), { key: signing.privateKey, dsaEncoding: 'ieee-p1363' });
  const publicIdentity = {
    identityKey: plain(identity.getPublicKey()),
    signingKey: plain(signingKey),
    identityKeySignature: plain(
      signFor('e2ee-chat/v1/signature/ecdh-public-key', identity.getPublicKey()),
    ),
  };
  return { identity, signFor, publicIdentity };
}

/** Someone who uses packages/crypto. */
async function newUser() {
  const [identityPair, signing] = [await generateEcdhKeyPair(), await generateSigningKeyPair()];
  return {
    signing,
    identity: await createSignedIdentity(identityPair, signing),
    identityPrivateKey: identityPair.privateKey,
  };
}

/** Splits a message as docs/MESSAGE_FORMAT.md says. */
function parse(message: Uint8Array) {
  const bytes = Buffer.from(message);
  let offset = 0;
  const take = (length: number) => bytes.subarray(offset, (offset += length));
  const version = take(1)[0];
  take(16 + 8);
  const sender = take(take(1)[0] ?? 0).toString();
  const recipient = take(take(1)[0] ?? 0).toString();
  const type = take(1)[0];
  if (type !== 1) throw new Error('This test expects a handshake');
  const identityKey = take(65);
  const signingKey = take(65);
  const signature = take(64);
  const ephemeralKey = take(65);
  const signedPrekeyId = take(4).readUInt32BE();
  const oneTimePrekeyId = take(1)[0] === 1 ? take(4).readUInt32BE() : null;
  const ratchetKey = take(65);
  const counter = take(4).readUInt32BE();
  take(4);
  const header = bytes.subarray(0, offset);
  const iv = take(12);
  const ciphertext = bytes.subarray(offset, -TAG_BYTES);
  const tag = bytes.subarray(-TAG_BYTES);
  return {
    ...{ version, sender, recipient, identityKey, signingKey, signature, ephemeralKey },
    ...{ signedPrekeyId, oneTimePrekeyId, ratchetKey, counter, header, iv, ciphertext, tag },
  };
}

it('a receiver written from the documents reads our first messages, and we read its answer', async () => {
  const alice = await newUser();
  const bob = newIdentity();
  const prekey = newKey();
  const oneTime = newKey();
  const createdAt = Date.now();
  const { secret, handshake } = await startHandshake(alice, {
    identity: bob.publicIdentity,
    signedPrekey: {
      keyId: 9,
      createdAt,
      publicKey: plain(prekey.getPublicKey()),
      signature: plain(
        bob.signFor(
          'e2ee-chat/v2/signature/signed-prekey',
          Buffer.concat([uint32(9), uint64(createdAt), prekey.getPublicKey()]),
        ),
      ),
    },
    oneTimePrekey: { keyId: 4, publicKey: plain(oneTime.getPublicKey()) },
  });
  const context = {
    senderId: 'alice',
    recipientId: 'bob',
    sender: alice.identity,
    recipient: bob.publicIdentity,
  };
  const reference = { type: 'handshake', handshake } as const;
  let state = await startRatchet(secret, plain(prekey.getPublicKey()));
  // The app fills its JSON up with spaces, which any reader of JSON skips.
  const padded = '{"type":"text","text":"Yes"}'.padEnd(512);
  const texts = ['The first one 👋', 'and the second', padded];
  const messages = [];
  for (const text of texts) {
    const sealed = await sealMessage(state, context, reference, text);
    state = sealed.state;
    messages.push(sealed.message);
  }

  // From here on, only the documents and Node.js.
  const keysOf = (from: { identityKey: Uint8Array; signingKey: Uint8Array }) =>
    Buffer.concat([from.identityKey, from.signingKey]);
  const parts = messages.map(parse);
  const [first] = parts;
  if (!first) throw new Error('No message');
  expect(first).toMatchObject({ version: 3, sender: 'alice', recipient: 'bob' });
  expect(first).toMatchObject({ signedPrekeyId: 9, oneTimePrekeyId: 4 });
  const signingKey = createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: first.signingKey.subarray(1, 33).toString('base64url'),
      y: first.signingKey.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  });
  expect(
    verify(
      'sha256',
      labelled('e2ee-chat/v1/signature/ecdh-public-key', first.identityKey),
      { key: signingKey, dsaEncoding: 'ieee-p1363' },
      first.signature,
    ),
  ).toBe(true);

  const root = firstRoot([
    prekey.computeSecret(first.identityKey),
    bob.identity.computeSecret(first.ephemeralKey),
    prekey.computeSecret(first.ephemeralKey),
    oneTime.computeSecret(first.ephemeralKey),
  ]);
  const received = step(root, prekey.computeSecret(first.ratchetKey));
  let { chain } = received;
  for (const [index, part] of parts.entries()) {
    expect(part.counter).toBe(index);
    const decipher = createDecipheriv('aes-256-gcm', hmac(chain, 1), part.iv);
    decipher.setAAD(Buffer.concat([part.header, keysOf(first), keysOf(bob.publicIdentity)]));
    decipher.setAuthTag(part.tag);
    const text = Buffer.concat([decipher.update(part.ciphertext), decipher.final()]);
    expect(text.toString()).toBe(texts[index]);
    chain = hmac(chain, 2);
  }

  // The answer turns the ratchet, and names the session instead of repeating the handshake.
  const ratchet: ECDH = newKey();
  const sending = step(received.root, ratchet.computeSecret(first.ratchetKey));
  const sessionId = createHash('sha256')
    .update(labelled('e2ee-chat/v2/session-id', first.ephemeralKey))
    .digest()
    .subarray(0, 16);
  const name = (text: string) => Buffer.concat([Buffer.of(text.length), Buffer.from(text)]);
  const header = Buffer.concat([
    ...[Buffer.of(3), randomBytes(16), uint64(Date.now()), name('bob'), name('alice')],
    ...[Buffer.of(2), sessionId, ratchet.getPublicKey(), uint32(0), uint32(0)],
  ]);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', hmac(sending.chain, 1), iv);
  cipher.setAAD(Buffer.concat([header, keysOf(bob.publicIdentity), keysOf(first)]));
  const ciphertext = Buffer.concat([cipher.update('Understood', 'utf8'), cipher.final()]);
  const answer = plain(Buffer.concat([header, iv, ciphertext, cipher.getAuthTag()]));
  const opened = await openMessage(
    state,
    {
      senderId: 'bob',
      recipientId: 'alice',
      sender: bob.publicIdentity,
      recipient: alice.identity,
    },
    answer,
  );
  expect(opened.text).toBe('Understood');
});

it('we read the first message of a sender written from the documents, without a one-time prekey', async () => {
  const bob = await newUser();
  const prekeyPair = await generateEcdhKeyPair();
  const details = {
    keyId: 1,
    createdAt: Date.now(),
    publicKey: await exportPublicKey(prekeyPair.publicKey),
  };
  const signature = await signPrekey(bob.signing.privateKey, details);
  const { identity } = bob;
  const signedPrekey = { ...details, signature };
  const alice = newIdentity();
  const [ephemeral, ratchet] = [newKey(), newKey()];
  const root = firstRoot([
    alice.identity.computeSecret(signedPrekey.publicKey),
    ephemeral.computeSecret(identity.identityKey),
    ephemeral.computeSecret(signedPrekey.publicKey),
  ]);
  const { chain } = step(root, ratchet.computeSecret(signedPrekey.publicKey));
  const { identityKey, signingKey, identityKeySignature } = alice.publicIdentity;
  const header = Buffer.concat([
    ...[Buffer.of(3), randomBytes(16), uint64(Date.now())],
    ...[Buffer.of(5), Buffer.from('alice'), Buffer.of(3), Buffer.from('bob')],
    ...[Buffer.of(1), identityKey, signingKey, identityKeySignature, ephemeral.getPublicKey()],
    ...[uint32(signedPrekey.keyId), Buffer.of(0), ratchet.getPublicKey(), uint32(0), uint32(0)],
  ]);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', hmac(chain, 1), iv);
  cipher.setAAD(
    Buffer.concat([header, identityKey, signingKey, identity.identityKey, identity.signingKey]),
  );
  const ciphertext = Buffer.concat([cipher.update('Hello Bob', 'utf8'), cipher.final()]);
  const message = plain(Buffer.concat([header, iv, ciphertext, cipher.getAuthTag()]));

  const accepted = await acceptHandshake(
    bob,
    { signedPrekey: prekeyPair.privateKey, oneTimePrekey: null },
    {
      identity: alice.publicIdentity,
      ephemeralKey: plain(ephemeral.getPublicKey()),
      signedPrekeyId: signedPrekey.keyId,
      oneTimePrekeyId: null,
    },
  );
  const state = await acceptRatchet(accepted.secret, {
    publicKey: signedPrekey.publicKey,
    privateKey: prekeyPair.privateKey,
  });
  const opened = await openMessage(
    state,
    {
      senderId: 'alice',
      recipientId: 'bob',
      sender: alice.publicIdentity,
      recipient: identity,
    },
    message,
  );
  expect(opened.text).toBe('Hello Bob');
});
