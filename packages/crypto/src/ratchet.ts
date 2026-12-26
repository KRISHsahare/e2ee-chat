/**
 * The Double Ratchet, which gives every message its own key. It follows Signal's specification:
 * https://signal.org/docs/specifications/doubleratchet/ (without header encryption).
 *
 * Nothing here changes a state. Each function returns a new one, and the caller decides whether
 * to keep it. That is what makes a forged message harmless: its new state is never returned.
 */
import { type Bytes, equalBytes } from './bytes.ts';
import { DecryptionError } from './errors.ts';
import {
  advanceChain,
  deriveRatchetKeys,
  deriveRootKey,
  deriveSharedSecret,
} from './key-derivation.ts';
import { exportPublicKey, generateEcdhKeyPair, importEcdhPublicKey } from './keys.ts';

/**
 * How many keys may be stored for messages that have not arrived, and how many a single message
 * may skip. Without a limit, one message with a huge counter could keep a device busy forever.
 */
export const MAX_SKIPPED_KEYS = 1000;

export interface RatchetKeyPair {
  publicKey: Bytes;
  privateKey: CryptoKey;
}

/** Sent with every message, so the recipient can find the key. Called DH, N and PN by Signal. */
export interface RatchetHeader {
  /** The sender's current ratchet public key. */
  ratchetKey: Bytes;
  /** Position of this message in its chain, from 0. */
  counter: number;
  /** How many messages the sender's previous chain had. */
  previousCount: number;
}

interface Chain {
  key: CryptoKey;
  /** How many message keys it has given so far. */
  count: number;
}

interface SkippedKey {
  ratchetKey: Bytes;
  counter: number;
  messageKey: CryptoKey;
  /** When it was skipped. Missing in states from before keys expired. */
  skippedAt?: number;
}

/** Everything one side remembers about a session. It is secret. */
export interface RatchetState {
  rootKey: Bytes;
  ownKeyPair: RatchetKeyPair;
  peerKey: Bytes | null;
  /** Null for a recipient who has not received anything yet. */
  sending: Chain | null;
  receiving: Chain | null;
  /** Length of our previous sending chain. */
  previousCount: number;
  /** Keys for messages that have not arrived, oldest first. */
  skippedKeys: SkippedKey[];
}

/** Starts as the sender, who can send at once. The peer's first ratchet key is their prekey. */
export async function startRatchet(
  secret: CryptoKey,
  peerSignedPrekey: Bytes,
  version: 3 | 4 = 3,
): Promise<RatchetState> {
  const ownKeyPair = await newRatchetKeyPair();
  const { rootKey, chainKey } = await turn(
    await deriveRootKey(secret, version),
    ownKeyPair,
    peerSignedPrekey,
  );
  return {
    rootKey,
    ownKeyPair,
    peerKey: peerSignedPrekey,
    sending: { key: chainKey, count: 0 },
    receiving: null,
    previousCount: 0,
    skippedKeys: [],
  };
}

/** Starts as the recipient, who must receive a message before sending one. */
export async function acceptRatchet(
  secret: CryptoKey,
  signedPrekey: RatchetKeyPair,
  version: 3 | 4 = 3,
): Promise<RatchetState> {
  const { publicKey, privateKey } = signedPrekey;
  return {
    rootKey: await deriveRootKey(secret, version),
    ownKeyPair: { publicKey, privateKey },
    peerKey: null,
    sending: null,
    receiving: null,
    previousCount: 0,
    skippedKeys: [],
  };
}

/** Gives the key for our next message. The returned state can no longer produce that key. */
export async function nextSendingKey(state: RatchetState) {
  if (!state.sending) throw new Error('Cannot send before receiving the first message');
  const { chainKey, messageKey } = await advanceChain(state.sending.key);
  const header: RatchetHeader = {
    ratchetKey: state.ownKeyPair.publicKey,
    counter: state.sending.count,
    previousCount: state.previousCount,
  };
  const sending = { key: chainKey, count: state.sending.count + 1 };
  return { messageKey, header, state: { ...state, sending } };
}

export interface ReceivingKey {
  messageKey: CryptoKey;
  /** Gives the state after this message. Call it only once the message has been decrypted. */
  commit: () => Promise<RatchetState>;
}

/**
 * Finds the key for a received message. The header is not authenticated yet, so the result must
 * be thrown away if decryption fails. Throws DecryptionError if the key was used before, or if
 * the message skips too many others.
 */
export async function receivingKeyFor(
  state: RatchetState,
  header: RatchetHeader,
): Promise<ReceivingKey> {
  const { ratchetKey, counter, previousCount } = header;
  const saved = state.skippedKeys.find(
    (key) => key.counter === counter && equalBytes(key.ratchetKey, ratchetKey),
  );
  if (saved) {
    const skippedKeys = state.skippedKeys.filter((key) => key !== saved);
    return {
      messageKey: saved.messageKey,
      commit: () => Promise.resolve({ ...state, skippedKeys }),
    };
  }

  const isNewRatchetKey = !state.peerKey || !equalBytes(state.peerKey, ratchetKey);
  if (!isNewRatchetKey) {
    if (!state.receiving || counter < state.receiving.count) {
      throw new DecryptionError('The key for this message was already used or never existed');
    }
    checkSkipped(counter - state.receiving.count);
    const { messageKey, chain, skipped } = await advanceTo(state.receiving, ratchetKey, counter);
    const skippedKeys = limit([...state.skippedKeys, ...skipped]);
    return {
      messageKey,
      commit: () => Promise.resolve({ ...state, receiving: chain, skippedKeys }),
    };
  }

  // The peer has a new key pair, so the conversation changed direction. First, keep the keys for
  // messages of the old chain that are still on their way.
  const missed = state.receiving ? Math.max(0, previousCount - state.receiving.count) : 0;
  checkSkipped(missed + counter);
  const old =
    state.receiving && state.peerKey && missed > 0
      ? await skipTo(state.receiving, state.peerKey, previousCount)
      : { skipped: [] };
  const received = await turn(state.rootKey, state.ownKeyPair, ratchetKey);
  const { messageKey, chain, skipped } = await advanceTo(
    { key: received.chainKey, count: 0 },
    ratchetKey,
    counter,
  );
  return {
    messageKey,
    commit: async () => {
      const ownKeyPair = await newRatchetKeyPair();
      const next = await turn(received.rootKey, ownKeyPair, ratchetKey);
      return {
        rootKey: next.rootKey,
        ownKeyPair,
        peerKey: ratchetKey,
        sending: { key: next.chainKey, count: 0 },
        receiving: chain,
        previousCount: state.sending?.count ?? 0,
        skippedKeys: limit([...state.skippedKeys, ...old.skipped, ...skipped]),
      };
    },
  };
}

/**
 * Deletes the keys of messages that did not arrive in time. Whoever steals the state later cannot
 * read those messages then, and neither can we.
 */
export function expireSkippedKeys(state: RatchetState, before: number): RatchetState {
  const skippedKeys = state.skippedKeys
    // For keys without a date, the time starts now.
    .map((key) => ({ ...key, skippedAt: key.skippedAt ?? Date.now() }))
    .filter(({ skippedAt }) => skippedAt >= before);
  return { ...state, skippedKeys };
}

/** One Diffie-Hellman ratchet step: mixes a new ECDH result into the root key. */
async function turn(rootKey: Bytes, { privateKey }: RatchetKeyPair, peerKey: Bytes) {
  return deriveRatchetKeys(
    rootKey,
    await deriveSharedSecret(privateKey, await importEcdhPublicKey(peerKey)),
  );
}

/** Moves a chain to a position, collecting the keys on the way. */
async function skipTo(start: Chain, ratchetKey: Bytes, counter: number) {
  let chain = start;
  const skipped: SkippedKey[] = [];
  const skippedAt = Date.now();
  while (chain.count < counter) {
    const { chainKey, messageKey } = await advanceChain(chain.key);
    skipped.push({ ratchetKey, counter: chain.count, messageKey, skippedAt });
    chain = { key: chainKey, count: chain.count + 1 };
  }
  return { chain, skipped };
}

/** Like skipTo, and then takes the key at that position too. */
async function advanceTo(start: Chain, ratchetKey: Bytes, counter: number) {
  const { chain, skipped } = await skipTo(start, ratchetKey, counter);
  const { chainKey, messageKey } = await advanceChain(chain.key);
  return { messageKey, chain: { key: chainKey, count: counter + 1 }, skipped };
}

function checkSkipped(count: number): void {
  if (count > MAX_SKIPPED_KEYS) throw new DecryptionError('The message skips too many others');
}

/** Drops the oldest keys, whose messages are the least likely to still arrive. */
function limit(keys: SkippedKey[]): SkippedKey[] {
  return keys.slice(-MAX_SKIPPED_KEYS);
}

async function newRatchetKeyPair(): Promise<RatchetKeyPair> {
  const { publicKey, privateKey } = await generateEcdhKeyPair();
  return { publicKey: await exportPublicKey(publicKey), privateKey };
}
