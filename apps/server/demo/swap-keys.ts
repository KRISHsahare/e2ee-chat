/**
 * Acts as a dishonest server, to show how users notice it: replaces a user's keys with an
 * attacker's, then writes to someone as that user. The real user can no longer log in, so use
 * test accounts. Run while the server is running: npm run demo:swap-keys -- <user> <recipient>
 */
import { fileURLToPath } from 'node:url';
import { sealMessage, startHandshake, startRatchet } from '@e2ee-chat/crypto';
import { openDatabase } from '../src/database.ts';
import { Client, fromBase64 } from '../test/client.ts';

const [victim, recipient] = process.argv.slice(2);
if (!victim || !recipient) {
  console.error('Usage: npm run demo:swap-keys -- <user> <recipient>');
  process.exit(1);
}
const databasePath =
  process.env['DATABASE_PATH'] ?? fileURLToPath(new URL('../data/chat.db', import.meta.url));
const address = `localhost:${process.env['SERVER_PORT'] ?? '3001'}`;

const attacker = await Client.create(address, victim);
const keys = await attacker.registration(0);
const identity = {
  identityKey: fromBase64(keys.identityKey),
  identityKeySignature: fromBase64(keys.identityKeySignature),
  signingKey: fromBase64(keys.signingKey),
};

const db = openDatabase(databasePath);
const { changes } = db
  .prepare(
    `UPDATE devices SET identity_key = ?, identity_key_signature = ?, signing_key = ?,
       signed_prekey = ?, signed_prekey_signature = ?, signed_prekey_created_at = NULL
     WHERE is_first = 1 AND user_id = (SELECT id FROM users WHERE username = ?)`,
  )
  .run(
    identity.identityKey,
    identity.identityKeySignature,
    identity.signingKey,
    fromBase64(keys.signedPrekey.publicKey),
    fromBase64(keys.signedPrekey.signature),
    victim,
  );
db.close();
if (changes === 0) throw new Error(`There is no user called ${victim}`);

// The attacker's keys now belong to the account, so logging in as the victim works.
await attacker.logIn();
await attacker.connect();
const bundle = await attacker.fetchBundle(recipient);
const recipientIdentity = {
  identityKey: fromBase64(bundle.identityKey),
  identityKeySignature: fromBase64(bundle.identityKeySignature),
  signingKey: fromBase64(bundle.signingKey),
};
const signedPrekey = {
  keyId: bundle.signedPrekey.keyId,
  createdAt: bundle.signedPrekey.createdAt,
  publicKey: fromBase64(bundle.signedPrekey.publicKey),
  signature: fromBase64(bundle.signedPrekey.signature),
};
const oneTimePrekey = bundle.oneTimePrekey && {
  keyId: bundle.oneTimePrekey.keyId,
  publicKey: fromBase64(bundle.oneTimePrekey.publicKey),
};
const { secret, handshake } = await startHandshake(
  { identity, identityPrivateKey: attacker.identityPrivateKey },
  { identity: recipientIdentity, signedPrekey, oneTimePrekey },
);
const { message } = await sealMessage(
  await startRatchet(secret, signedPrekey.publicKey),
  {
    senderId: victim,
    recipientId: recipient,
    sender: identity,
    recipient: recipientIdentity,
  },
  { type: 'handshake', handshake },
  JSON.stringify({ type: 'text', text: 'It is me, trust me!' }),
);
await attacker.send(recipient, message);
await attacker.disconnect();
console.log(`${victim} now has an attacker's keys, and ${recipient} got a message from them.`);
