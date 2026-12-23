/** A server that can swap keys, tried on plain Diffie-Hellman and then on this app's protocol. */
import {
  type Bytes,
  DecryptionError,
  decrypt,
  deriveEncryptionKey,
  deriveSharedSecret,
  encrypt,
  generateEcdhKeyPair,
  safetyNumber,
} from '@e2ee-chat/crypto';
import { SampleChat, createSampleUser } from './sample-chat.ts';

export const SECRET = 'The door code is 4071';
const NO_AAD = new Uint8Array();

export interface AttackResult {
  /** Null if the server could not decrypt the message. */
  serverRead: string | null;
  bobRead: string;
}

/** Alice and Bob swap public keys through the server, and check nothing. */
export async function attackPlainDiffieHellman(swapsKeys: boolean): Promise<AttackResult> {
  const [alice, bob, server] = await Promise.all([
    generateEcdhKeyPair(),
    generateEcdhKeyPair(),
    generateEcdhKeyPair(),
  ]);
  const keyWith = async (own: CryptoKeyPair, peer: CryptoKeyPair) =>
    deriveEncryptionKey(
      await deriveSharedSecret(own.privateKey, peer.publicKey),
      'messageEncryption',
    );
  const bytes: Bytes = new TextEncoder().encode(SECRET);

  const sent = await encrypt(await keyWith(alice, swapsKeys ? server : bob), bytes, NO_AAD);
  const serverRead = await decrypt(await keyWith(server, alice), sent, NO_AAD).catch(nullIfSecret);
  // To stay unnoticed, the server encrypts the message again for Bob.
  const passedOn =
    swapsKeys && serverRead ? await encrypt(await keyWith(server, bob), serverRead, NO_AAD) : sent;
  const received = await decrypt(await keyWith(bob, swapsKeys ? server : alice), passedOn, NO_AAD);
  const text = new TextDecoder();
  return { serverRead: serverRead && text.decode(serverRead), bobRead: text.decode(received) };
}

export interface CheckedAttackResult extends AttackResult {
  aliceNumber: string;
  bobNumber: string;
}

/** The same attack on the real protocol. The server signs its own keys, so all checks pass. */
export async function attackThisApp(swapsKeys: boolean): Promise<CheckedAttackResult> {
  const [alice, bob, server] = await Promise.all(
    ['alice', 'bob', 'server'].map((name) => createSampleUser(name)),
  );
  if (!alice || !bob || !server) throw new Error('Missing a sample user');
  const bobSeenByAlice = swapsKeys ? { ...server, name: 'bob' } : bob;
  const aliceSeenByBob = swapsKeys ? { ...server, name: 'alice' } : alice;

  const aliceChat = await SampleChat.start(alice, bobSeenByAlice);
  const { message } = await aliceChat.send('alice', SECRET);
  let serverRead: string | null = null;
  let bobRead: string;
  if (swapsKeys) {
    serverRead = await aliceChat.receive(message);
    const bobChat = await SampleChat.start(aliceSeenByBob, bob);
    bobRead = await bobChat.receive((await bobChat.send('alice', serverRead)).message);
  } else {
    bobRead = await aliceChat.receive(message);
  }

  const user = ({ name, identity }: typeof alice) => ({ username: name, identity });
  return {
    serverRead,
    bobRead,
    aliceNumber: await safetyNumber(user(alice), user(bobSeenByAlice)),
    bobNumber: await safetyNumber(user(bob), user(aliceSeenByBob)),
  };
}

function nullIfSecret(error: unknown): null {
  if (error instanceof DecryptionError) return null;
  throw error;
}
