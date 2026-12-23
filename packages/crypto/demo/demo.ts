/** Alice sends Bob one encrypted message, and every step is printed. Run: npm run demo */
import {
  type Bytes,
  deriveEncryptionKey,
  deriveSharedSecret,
  exportPublicKey,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  importEcdhPublicKey,
  importSigningPublicKey,
  openMessage,
  sealMessage,
  sign,
  verify,
} from '../src/index.ts';
import { parseMessage } from '../src/message.ts';

const participants = { senderId: 'alice', recipientId: 'bob' };
const text = 'Hi Bob! Lunch at noon?';

const hex = (bytes: Bytes) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
let stepNumber = 0;
const step = (title: string) => {
  stepNumber += 1;
  console.log(`\n${String(stepNumber)}. ${title}`);
};
const show = (label: string, value: string) => {
  console.log(`   ${label.padEnd(22)} ${value}`);
};

/** Creates one person's keys, plus the public bundle they give to the server. */
async function createPerson() {
  const signing = await generateSigningKeyPair();
  const ecdh = await generateEcdhKeyPair();
  const ecdhPublicKey = await exportPublicKey(ecdh.publicKey);
  return {
    ecdhPrivateKey: ecdh.privateKey,
    bundle: {
      signingPublicKey: await exportPublicKey(signing.publicKey),
      ecdhPublicKey,
      signature: await sign(signing.privateKey, 'ecdhPublicKey', ecdhPublicKey),
    },
  };
}
type Bundle = Awaited<ReturnType<typeof createPerson>>['bundle'];

/** Checks the signature on a peer's ECDH key, then derives the shared message key. */
async function deriveMessageKey(ourPrivateKey: CryptoKey, peer: Bundle) {
  const signingKey = await importSigningPublicKey(peer.signingPublicKey);
  if (!(await verify(signingKey, 'ecdhPublicKey', peer.signature, peer.ecdhPublicKey))) {
    throw new Error('The signature on the public key is not valid');
  }
  const peerKey = await importEcdhPublicKey(peer.ecdhPublicKey);
  return deriveEncryptionKey(await deriveSharedSecret(ourPrivateKey, peerKey), 'messageEncryption');
}

async function tryToOpen(key: CryptoKey, message: Bytes): Promise<string> {
  try {
    return `opened: ${(await openMessage(key, participants, message)).text}`;
  } catch (error) {
    return `rejected (${error instanceof Error ? error.name : String(error)})`;
  }
}

step('Alice and Bob each create a signing key pair and an ECDH key pair');
const alice = await createPerson();
const bob = await createPerson();
show('Private keys', 'non-extractable, so this demo cannot print them');
show('Alice ECDH public key', hex(alice.bundle.ecdhPublicKey));
show('Bob ECDH public key', hex(bob.bundle.ecdhPublicKey));

step('Each signs their ECDH public key, then they swap public keys through the server');
show('Alice signature', hex(alice.bundle.signature));
show('Bob signature', hex(bob.bundle.signature));
show('Note', 'they must compare signing keys outside the app, or the server could swap them');

step("Each checks the other's signature, then runs ECDH and HKDF-SHA-256");
const aliceKey = await deriveMessageKey(alice.ecdhPrivateKey, bob.bundle);
const bobKey = await deriveMessageKey(bob.ecdhPrivateKey, alice.bundle);
show('Signatures', 'both valid');
show('Alice computes', "HKDF(ECDH(Alice's private key, Bob's public key))");
show('Bob computes', "HKDF(ECDH(Bob's private key, Alice's public key))");
show('Result', 'an AES-256 key each; step 6 shows that the two are the same');

step('Alice encrypts with AES-256-GCM');
const message = await sealMessage(aliceKey, participants, text);
const { header, headerBytes, iv, ciphertext } = parseMessage(message);
show('Plaintext', text);
show('Header (AAD)', hex(headerBytes));
show('  version', String(header.version));
show('  message ID', hex(header.messageId));
show('  sent at', new Date(header.sentAt).toISOString());
show('  from / to', `${header.senderId} / ${header.recipientId}`);
show('IV', hex(iv));
show('Ciphertext', hex(ciphertext.slice(0, -16)));
show('Tag', hex(ciphertext.slice(-16)));

step('The server forwards the message');
show('Whole message', `${String(message.length)} bytes`);
show('Server can read', 'the header and the message size');
show('Server cannot read', 'the text');

step('Bob decrypts');
const opened = await openMessage(bobKey, participants, message);
show('Text', opened.text);
show('Same as Alice sent?', opened.text === text ? 'yes' : 'NO');

step('Two attacks');
const eve = await createPerson();
const eveKey = await deriveMessageKey(eve.ecdhPrivateKey, alice.bundle);
const tampered = message.slice();
tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
const eveResult = await tryToOpen(eveKey, message);
const tamperedResult = await tryToOpen(bobKey, tampered);
show('Eve uses her own key', eveResult);
show('One bit is changed', tamperedResult);

const worked =
  opened.text === text && eveResult.startsWith('rejected') && tamperedResult.startsWith('rejected');
if (!worked) throw new Error('The demo did not behave as expected');
console.log('\nDone.');
