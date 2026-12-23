/** Alice and Bob exchange encrypted messages, and every step is printed. Run: npm run demo */
import {
  type Bytes,
  type MessageContext,
  type RatchetState,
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
  const prekey = { keyId: 1, createdAt: Date.now(), publicKey };
  const signature = await signPrekey(signingPair.privateKey, prekey);
  return {
    own: { identity, identityPrivateKey: identityPair.privateKey },
    prekeys: { signedPrekey: signedPrekey.privateKey, oneTimePrekey: oneTimePrekey.privateKey },
    signedPrekeyPair: { publicKey, privateKey: signedPrekey.privateKey },
    bundle: {
      identity,
      signedPrekey: { ...prekey, signature },
      oneTimePrekey: { keyId: 1, publicKey: await exportPublicKey(oneTimePrekey.publicKey) },
    },
  };
}

async function tryToOpen(state: RatchetState, context: MessageContext, message: Bytes) {
  try {
    return `opened: ${(await openMessage(state, context, message)).text}`;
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
const aliceStart = await startRatchet(started.secret, bob.bundle.signedPrekey.publicKey);
show('Ratchet', 'started with HKDF-SHA-256 of all four');
show('Note', 'users must compare signing keys outside the app, or the server could swap them');

step('Alice takes the first message key from her chain and encrypts with AES-256-GCM');
const reference = { type: 'handshake', handshake: started.handshake } as const;
const sealed = await sealMessage(aliceStart, context, reference, text);
const { message } = sealed;
const { header, headerBytes, iv, ciphertext } = parseMessage(message);
show('Plaintext', text);
show('Header', `${String(headerBytes.length)} bytes, including the handshake`);
show('  version', String(header.version));
show('  message ID', hex(header.messageId));
show('  sent at', new Date(header.sentAt).toISOString());
show('  from / to', `${header.senderId} / ${header.recipientId}`);
show('  ratchet key', hex(header.ratchet.ratchetKey));
show('  counter', String(header.ratchet.counter));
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
const bobStart = await acceptRatchet(accepted.secret, bob.signedPrekeyPair);
const opened = await openMessage(bobStart, context, message);
show('Text', opened.text);
show('Same as Alice sent?', opened.text === text ? 'yes' : 'NO');
show('Next', 'Bob deletes the one-time prekey, so nobody can repeat ECDH 4');

step('The conversation continues, and every message has a new key');
const backContext: MessageContext = {
  senderId: 'bob',
  recipientId: 'alice',
  sender: bob.own.identity,
  recipient: alice.own.identity,
};
const session = { type: 'session', sessionId: started.sessionId } as const;
const reply = await sealMessage(opened.state, backContext, session, 'Yes, see you there!');
const openedReply = await openMessage(sealed.state, backContext, reply.message);
const second = await sealMessage(openedReply.state, context, session, 'Great');
const openedSecond = await openMessage(reply.state, context, second.message);
show('Bob replies', openedReply.text);
show('Alice answers', openedSecond.text);
show('New ratchet key (Bob)', hex(openedReply.header.ratchet.ratchetKey));
show('New ratchet key (Alice)', hex(openedSecond.header.ratchet.ratchetKey));

step('Three attacks');
const eve = await createPerson();
const eveSecret = (await acceptHandshake(eve.own, eve.prekeys, started.handshake)).secret;
const eveState = await acceptRatchet(eveSecret, eve.signedPrekeyPair);
const tampered = message.slice();
tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
const eveResult = await tryToOpen(eveState, context, message);
const tamperedResult = await tryToOpen(bobStart, context, tampered);
const stolenResult = await tryToOpen(openedSecond.state, context, message);
show('Eve uses her own keys', eveResult);
show('One bit is changed', tamperedResult);
show("Bob's state is stolen", `his first message: ${stolenResult}`);

const worked =
  opened.text === text &&
  [eveResult, tamperedResult, stolenResult].every((result) => result.startsWith('rejected'));
if (!worked) throw new Error('The demo did not behave as expected');
console.log('\nDone.');
