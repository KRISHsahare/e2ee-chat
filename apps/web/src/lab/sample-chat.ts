/** Two sample users who chat inside this page, using the same crypto code as the real chat. */
import {
  type Bytes,
  type Handshake,
  type OwnIdentity,
  type PrekeyBundle,
  type RatchetKeyPair,
  type RatchetState,
  acceptHandshake,
  acceptRatchet,
  createSignedIdentity,
  exportPublicKey,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  nextSendingKey,
  openMessage,
  readUnverifiedHeader,
  sealMessage,
  signPrekey,
  startHandshake,
  startRatchet,
} from '@e2ee-chat/crypto';
import { decodeContent, encodeContent } from '../client/content.ts';
import { toHex } from '../client/encoding.ts';

export interface SampleUser extends OwnIdentity {
  name: string;
  signingPrivateKey: CryptoKey;
  signedPrekey: PrekeyBundle['signedPrekey'] & RatchetKeyPair;
}

export async function createSampleUser(name: string): Promise<SampleUser> {
  const [identityPair, signingPair, prekeyPair] = await Promise.all([
    generateEcdhKeyPair(),
    generateSigningKeyPair(),
    generateEcdhKeyPair(),
  ]);
  const publicKey = await exportPublicKey(prekeyPair.publicKey);
  const prekey = { keyId: 1, createdAt: Date.now(), publicKey };
  return {
    name,
    identity: await createSignedIdentity(identityPair, signingPair),
    identityPrivateKey: identityPair.privateKey,
    signingPrivateKey: signingPair.privateKey,
    signedPrekey: {
      ...prekey,
      signature: await signPrekey(signingPair.privateKey, prekey),
      privateKey: prekeyPair.privateKey,
    },
  };
}

interface Side {
  user: SampleUser;
  ratchet: RatchetState;
}

/** Short names for the keys used by one message. */
export interface KeyFingerprints {
  ratchetKey: string;
  rootKey: string;
  messageKey: string;
}

export interface SentMessage {
  message: Bytes;
  keys: KeyFingerprints;
}

/** One encrypted session. Everything is in memory, and gone when the page closes. */
export class SampleChat {
  readonly #sides: Map<string, Side>;
  /** Sent with every message until the first reply, as in the real chat. */
  #handshake: Handshake | null;
  readonly #sessionId: Bytes;
  #lastSend: Promise<unknown> = Promise.resolve();

  private constructor(sides: Side[], handshake: Handshake | null, sessionId: Bytes) {
    this.#sides = new Map(sides.map((side) => [side.user.name, side]));
    this.#handshake = handshake;
    this.#sessionId = sessionId;
  }

  static async start(
    first: SampleUser,
    second: SampleUser,
    oneTimePrekey: RatchetKeyPair | null = null,
  ): Promise<SampleChat> {
    const { identity, signedPrekey } = second;
    const sent = await startHandshake(first, {
      identity,
      signedPrekey,
      oneTimePrekey: oneTimePrekey && { keyId: 1, publicKey: oneTimePrekey.publicKey },
    });
    const received = await acceptHandshake(
      second,
      {
        signedPrekey: signedPrekey.privateKey,
        oneTimePrekey: oneTimePrekey && oneTimePrekey.privateKey,
      },
      sent.handshake,
    );
    const sides = [
      { user: first, ratchet: await startRatchet(sent.secret, signedPrekey.publicKey) },
      { user: second, ratchet: await acceptRatchet(received.secret, signedPrekey) },
    ];
    return new SampleChat(sides, sent.handshake, sent.sessionId);
  }

  /** The same keys again, as a thief would have them. The states are never changed, only replaced. */
  copy(): SampleChat {
    const copy = new SampleChat([], this.#handshake, this.#sessionId);
    for (const [name, side] of this.#sides) copy.#sides.set(name, { ...side });
    return copy;
  }

  /** What one side remembers, without any key. */
  async stateOf(name: string) {
    const { ratchet } = this.#route(name).sender;
    return {
      sent: ratchet.sending?.count ?? 0,
      received: ratchet.receiving?.count ?? 0,
      /** Messages that must have been sent, because later ones arrived. */
      missing: ratchet.skippedKeys.length,
      rootKey: await fingerprint(ratchet.rootKey),
      ownKey: await fingerprint(ratchet.ownKeyPair.publicKey),
    };
  }

  /** Whether the first reply is still to come, so that every message carries the handshake. */
  get sendsHandshake(): boolean {
    return this.#handshake !== null;
  }

  /** Encrypts a message. Runs one at a time, so that no key is ever used twice. */
  send(from: string, text: string): Promise<SentMessage> {
    const result = this.#lastSend.then(() => this.#seal(from, text));
    this.#lastSend = result.catch(() => undefined);
    return result;
  }

  async #seal(from: string, text: string): Promise<SentMessage> {
    const { sender, recipient } = this.#route(from);
    const { messageKey, header } = await nextSendingKey(sender.ratchet);
    const keys = {
      ratchetKey: await fingerprint(header.ratchetKey),
      rootKey: await fingerprint(sender.ratchet.rootKey),
      messageKey: await secretKeyFingerprint(messageKey),
    };
    const { message, state } = await sealMessage(
      sender.ratchet,
      contextOf(sender, recipient),
      this.#handshake
        ? { type: 'handshake', handshake: this.#handshake }
        : { type: 'session', sessionId: this.#sessionId },
      encodeContent({ type: 'text', text }),
    );
    sender.ratchet = state;
    return { message, keys };
  }

  /** Decrypts a message without saving anything, so the same one can be tried again. */
  async read(message: Bytes): Promise<string> {
    return (await this.#open(message)).text;
  }

  /** Decrypts a message and moves on, as the real chat does. The key is gone afterwards. */
  async receive(message: Bytes): Promise<string> {
    const { text, recipient, state } = await this.#open(message);
    recipient.ratchet = state;
    if (this.#handshake && readUnverifiedHeader(message).session.type === 'handshake') {
      // The recipient has the session now.
      this.#handshake = null;
    }
    return text;
  }

  async #open(message: Bytes) {
    const { sender, recipient } = this.#route(readUnverifiedHeader(message).senderId);
    const opened = await openMessage(recipient.ratchet, contextOf(sender, recipient), message);
    const content = decodeContent(opened.text);
    return { text: content.type === 'text' ? content.text : '', recipient, state: opened.state };
  }

  #route(from: string) {
    const sender = this.#sides.get(from);
    const recipient = [...this.#sides.values()].find((side) => side !== sender);
    if (!sender || !recipient) throw new Error(`${from} is not in this chat`);
    return { sender, recipient };
  }
}

function contextOf(sender: Side, recipient: Side) {
  return {
    senderId: sender.user.name,
    recipientId: recipient.user.name,
    sender: sender.user.identity,
    recipient: recipient.user.identity,
  };
}

const FINGERPRINT_BYTES = 4;

/** A short name for a key, made from its hash. */
export async function fingerprint(bytes: Bytes): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return toHex(hash.slice(0, FINGERPRINT_BYTES));
}

/**
 * Message keys cannot be exported, so this encrypts a fixed input and hashes the result. The
 * fixed IV is acceptable only because these keys protect nothing outside this page.
 */
async function secretKeyFingerprint(key: CryptoKey): Promise<string> {
  const algorithm = { name: 'AES-GCM', iv: new Uint8Array(12) };
  const encrypted = await crypto.subtle.encrypt(algorithm, key, new Uint8Array(16));
  return fingerprint(new Uint8Array(encrypted));
}
