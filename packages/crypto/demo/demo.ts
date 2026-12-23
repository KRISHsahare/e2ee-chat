/** Alice sends Bob one encrypted message, and every step is printed. Run: npm run demo */
import {
  type Bytes,
  type MessageContext,
  acceptHandshake,
  createSignedIdentity,
  deriveEncryptionKey,
  exportPublicKey,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  openMessage,
  sealMessage,
  sign,
  startHandshake,
} from '../src/index.ts';
import { parseMessage } from '../src/message.ts';

const text = 'Hi Bob! Lunch at noon?';

const hex = (bytes: Bytes) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
let stepNumber = 0;
const step = (title: string) => {
  stepNumber += 1;
  console.log(`\n${String(stepNumber)}. ${title}`);
};
const show = (label: string, value: string) => {
  console.log(`   ${label.padEnd(24)} ${value}`);
};

/** Creates one person's private keys, plus the public bundle they give to the server. */
async function createPerson() {
  const [identityPair, signingPair, signedPrekey, oneTimePrekey] = await Promise.all([
    generateEcdhKeyPair(),
    generateSigningKeyPair(),
    generateEcdhKeyPair(),
    generateEcdhKeyPair(),
  ]);
  const identity = await createSignedIdentity(identityPair, signingPair);
  const publicKey = await exportPublicKey(signedPrekey.publicKey);
  const signature = await sign(signingPair.privateKey, 'signedPrekey', publicKey);
  return {
    own: { identity, identityPrivateKey: identityPair.privateKey },
    prekeys: { signedPrekey: signedPrekey.privateKey, oneTimePrekey: oneTimePrekey.privateKey },
    bundle: {
      identity,
      signedPrekey: { keyId: 1, publicKey, signature },
      oneTimePrekey: { keyId: 1, publicKey: await exportPublicKey(oneTimePrekey.publicKey) },
    },
  };
}

async function tryToOpen(key: CryptoKey, context: MessageContext, message: Bytes) {
  try {
    return `opened: ${(await openMessage(key, context, message)).text}`;
  } catch (error) {
    return `rejected (${error instanceof Error ? error.name : String(error)})`;
  }
}

step('Alice and Bob each create an identity, a signed prekey and a one-time prekey');
const alice = await createPerson();
const bob = await createPerson();
const context: MessageContext = {
  senderId: 'alice',
  recipientId: 'bob',
  sender: alice.own.identity,
  recipient: bob.own.identity,
};
show('Private keys', 'non-extractable, so this demo cannot print them');
show('Bob identity key', hex(bob.bundle.identity.identityKey));
show('Bob signed prekey', hex(bob.bundle.signedPrekey.publicKey));
show('Bob prekey signature', hex(bob.bundle.signedPrekey.signature));
show('Bob one-time prekey', hex(bob.bundle.oneTimePrekey.publicKey));

step("Bob goes offline. Alice checks the signatures on Bob's keys and starts the handshake");
const started = await startHandshake(alice.own, bob.bundle);
show('Signatures', 'both valid');
show('New ephemeral key', hex(started.handshake.ephemeralKey));
show('ECDH 1', "Alice's identity key  with Bob's signed prekey");
show('ECDH 2', "Alice's ephemeral key with Bob's identity key");
show('ECDH 3', "Alice's ephemeral key with Bob's signed prekey");
show('ECDH 4', "Alice's ephemeral key with Bob's one-time prekey");
const aliceKey = await deriveEncryptionKey(started.secret, 'messageEncryption');
show('Message key', 'HKDF-SHA-256 of all four, for AES-256');
show('Note', 'users must compare signing keys outside the app, or the server could swap them');

step('Alice encrypts with AES-256-GCM');
const reference = { type: 'handshake', handshake: started.handshake } as const;
const message = await sealMessage(aliceKey, context, reference, text);
const { header, headerBytes, iv, ciphertext } = parseMessage(message);
show('Plaintext', text);
show('Header', `${String(headerBytes.length)} bytes, including the handshake`);
show('  version', String(header.version));
show('  message ID', hex(header.messageId));
show('  sent at', new Date(header.sentAt).toISOString());
show('  from / to', `${header.senderId} / ${header.recipientId}`);
show('AAD', "the header, then both users' identity and signing keys");
show('IV', hex(iv));
show('Ciphertext', hex(ciphertext.slice(0, -16)));
show('Tag', hex(ciphertext.slice(-16)));

step('The server forwards the message');
show('Whole message', `${String(message.length)} bytes`);
show('Server can read', 'the header and the message size');
show('Server cannot read', 'the text');

step('Bob comes online, does the same four ECDH operations from his side, and decrypts');
if (header.session.type !== 'handshake') throw new Error('Expected a handshake');
const accepted = await acceptHandshake(bob.own, bob.prekeys, header.session.handshake);
const bobKey = await deriveEncryptionKey(accepted.secret, 'messageEncryption');
const opened = await openMessage(bobKey, context, message);
show('Text', opened.text);
show('Same as Alice sent?', opened.text === text ? 'yes' : 'NO');
show('Next', 'Bob deletes the one-time prekey, so nobody can repeat ECDH 4');

step('Two attacks');
const eve = await createPerson();
const eveSecret = (await acceptHandshake(eve.own, eve.prekeys, started.handshake)).secret;
const eveKey = await deriveEncryptionKey(eveSecret, 'messageEncryption');
const tampered = message.slice();
tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
const eveResult = await tryToOpen(eveKey, context, message);
const tamperedResult = await tryToOpen(bobKey, context, tampered);
show('Eve uses her own keys', eveResult);
show('One bit is changed', tamperedResult);

const worked =
  opened.text === text && eveResult.startsWith('rejected') && tamperedResult.startsWith('rejected');
if (!worked) throw new Error('The demo did not behave as expected');
console.log('\nDone.');
