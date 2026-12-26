/**
 * A log of keys that exists only in the lab, to show how such a log works. AEGIS has none, and this
 * is not a service for real keys. The trees are real, the people and their keys are samples.
 */
import { type Bytes, generateSigningKeyPair } from '@e2ee-chat/crypto';
import { equalBytes as isSameHash, toHex } from '../client/encoding.ts';
import {
  type Fold,
  consistencyProof,
  inclusionProof,
  leafHash,
  rootFromInclusion,
  rootsFromConsistency,
  treeRoot,
} from './merkle.ts';

export interface Entry {
  /** The sequence number, counted from 0. */
  number: number;
  user: string;
  key: Bytes;
}

/** What the server signs: how many entries there are, and the root over all of them. */
export interface Head {
  size: number;
  root: Bytes;
  signature: Bytes;
}

/** What the server sends when someone asks for a key. It may leave out a proof. */
export interface Answer {
  entry: Entry;
  head: Head;
  inclusion: Bytes[] | null;
  /** From the tree that the person saw before. */
  consistency: Bytes[] | null;
}

export interface Check {
  label: string;
  /** "open" means that it could not be checked. That is not a pass. */
  state: 'good' | 'bad' | 'open';
  text: string;
  folds?: Fold[];
}

const utf8 = (text: string): Bytes => new TextEncoder().encode(text);

/** Not a real key, but always the same, so that everyone sees the same trees. */
export const sampleKey = async (name: string): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(`sample key of ${name}`)));

/** New for every run, and nobody can read the private one. */
export const newSigner = generateSigningKeyPair;

const ECDSA = { name: 'ECDSA', hash: 'SHA-256' };
/** The purpose comes first, so that a signature cannot be used for something else. */
const headBytes = (purpose: 'head' | 'witness', { size, root }: Pick<Head, 'size' | 'root'>) =>
  utf8(`lab key log, ${purpose}, ${String(size)} entries, root ${toHex(root)}`);
const signHead = async (
  signer: CryptoKeyPair,
  purpose: 'head' | 'witness',
  head: Pick<Head, 'size' | 'root'>,
): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.sign(ECDSA, signer.privateKey, headBytes(purpose, head)));

export const isSigned = (publicKey: CryptoKey, head: Head): Promise<boolean> =>
  crypto.subtle.verify(ECDSA, publicKey, head.signature, headBytes('head', head));

/** The sequence number is part of the entry, so an entry cannot move. */
export const hashOf = ({ number, user, key }: Entry): Promise<Bytes> =>
  leafHash(utf8(JSON.stringify([number, user, toHex(key)])));

/** The side of the server. It can also do what an honest one never would. */
export class KeyLog {
  readonly #signer: CryptoKeyPair;
  readonly #entries: Entry[];

  private constructor(signer: CryptoKeyPair, entries: Entry[]) {
    this.#signer = signer;
    this.#entries = entries;
  }

  /** With the same four people every time. */
  static async start(signer: CryptoKeyPair): Promise<KeyLog> {
    const log = new KeyLog(signer, []);
    for (const user of ['alice', 'bob', 'carol', 'dan']) {
      await log.publish(user, await sampleKey(user));
    }
    return log;
  }

  get entries(): readonly Entry[] {
    return this.#entries;
  }

  leaves(size = this.#entries.length): Promise<Bytes[]> {
    return Promise.all(this.#entries.slice(0, size).map(hashOf));
  }

  /** Adds an entry at the end. An honest server does nothing else. */
  async publish(user: string, key: Bytes): Promise<Entry> {
    const entry = { number: this.#entries.length, user, key };
    this.#entries.push(entry);
    return Promise.resolve(entry);
  }

  async head(size = this.#entries.length): Promise<Head> {
    const tree = { size, root: await treeRoot(await this.leaves(size)) };
    return { ...tree, signature: await signHead(this.#signer, 'head', tree) };
  }

  async consistency(seen: number, size = this.#entries.length): Promise<Bytes[] | null> {
    // Nothing leads from an empty tree, or back to a smaller one.
    return seen < 1 || seen > size ? null : consistencyProof(await this.leaves(size), seen);
  }

  /** For someone who saw a tree with so many entries before, or 0 on a first visit. */
  async answer(number: number, seen: number, size = this.#entries.length): Promise<Answer> {
    const entry = this.#entries[number];
    if (!entry) throw new Error('There is no such entry');
    return {
      entry,
      head: await this.head(size),
      inclusion: await inclusionProof(await this.leaves(size), number),
      consistency: await this.consistency(seen, size),
    };
  }

  /** Dishonest: a second history, signed with the same key. */
  fork(): KeyLog {
    return new KeyLog(this.#signer, [...this.#entries]);
  }

  /** Dishonest: changes what was published already. */
  replace(number: number, key: Bytes): Promise<void> {
    const entry = this.#entries[number];
    if (!entry) throw new Error('There is no such entry');
    this.#entries[number] = { ...entry, key };
    return Promise.resolve();
  }
}

/** Whether the second tree contains the first one unchanged, at its beginning. */
async function checkGrowth(
  seen: Head,
  head: Head,
  proof: Bytes[] | null,
): Promise<{ hasGrown: boolean; text: string; folds?: Fold[] }> {
  if (head.size < seen.size) {
    return { hasGrown: false, text: 'The log became shorter. Entries are missing.' };
  }
  if (head.size === seen.size) {
    const hasGrown = isSameHash(head.root, seen.root);
    const text = hasGrown
      ? 'The same tree as before.'
      : 'As many entries as before, but another root.';
    return { hasGrown, text };
  }
  if (!proof) return { hasGrown: false, text: 'The server sent no proof.' };
  const roots = await rootsFromConsistency(seen.size, head.size, seen.root, proof);
  const hasGrown =
    roots !== null && isSameHash(roots.old, seen.root) && isSameHash(roots.new, head.root);
  return {
    hasGrown,
    text: hasGrown
      ? `The first ${String(seen.size)} entries are still the same.`
      : 'The proof does not lead from the old root to the new one.',
    ...(roots && { folds: roots.folds }),
  };
}

/** Everything that an app can check alone. If one is "bad", it must not use the key. */
export async function checkAnswer(
  operator: CryptoKey,
  user: string,
  seen: Head | null,
  { entry, head, inclusion, consistency }: Answer,
): Promise<Check[]> {
  const isGenuine = await isSigned(operator, head);
  const path =
    inclusion && (await rootFromInclusion(await hashOf(entry), entry.number, head.size, inclusion));
  const isTheirs = entry.user === user;
  const isIncluded = isTheirs && path !== null && isSameHash(path.root, head.root);
  const growth = seen && (await checkGrowth(seen, head, consistency));
  return [
    {
      label: 'Signed by the server',
      state: isGenuine ? 'good' : 'bad',
      text: isGenuine ? 'The server stands by this root.' : 'The signature is wrong.',
    },
    {
      label: 'Inclusion proof',
      state: isIncluded ? 'good' : 'bad',
      text: isIncluded
        ? 'The key leads to the signed root.'
        : !isTheirs
          ? 'The entry belongs to someone else.'
          : inclusion
            ? 'The key leads to another root.'
            : 'The server sent no proof.',
      ...(path && { folds: path.folds }),
    },
    {
      label: 'Consistency proof',
      state: growth ? (growth.hasGrown ? 'good' : 'bad') : 'open',
      text: growth?.text ?? 'First visit, so there is no older tree to compare.',
      ...(growth?.folds && { folds: growth.folds }),
    },
  ];
}

/** Two signed trees that different people saw. "split" proves that the server told two stories. */
export function compareHeads(ours: Head, theirs: Head): 'same' | 'split' | 'unclear' {
  if (ours.size !== theirs.size) return 'unclear';
  return isSameHash(ours.root, theirs.root) ? 'same' : 'split';
}

/** Someone else who watches the log, remembers one history and signs only that. */
export class Witness {
  readonly #signer: CryptoKeyPair;
  readonly #operator: CryptoKey;
  /** Works for the server, and signs whatever it wants. */
  readonly #isColluding: boolean;
  #last: Head | null = null;

  private constructor(signer: CryptoKeyPair, operator: CryptoKey, isColluding: boolean) {
    this.#signer = signer;
    this.#operator = operator;
    this.#isColluding = isColluding;
  }

  static async start(operator: CryptoKey, isColluding = false): Promise<Witness> {
    return new Witness(await newSigner(), operator, isColluding);
  }

  /** The signature of the witness, or null if this does not continue what it saw before. */
  async confirm(head: Head, consistency: Bytes[] | null): Promise<Bytes | null> {
    if (!this.#isColluding) {
      if (!(await isSigned(this.#operator, head))) return null;
      if (this.#last && !(await checkGrowth(this.#last, head, consistency)).hasGrown) return null;
    }
    this.#last = head;
    return signHead(this.#signer, 'witness', head);
  }

  async hasConfirmed(head: Head, signature: Bytes | null): Promise<boolean> {
    if (!signature) return false;
    const { publicKey } = this.#signer;
    return crypto.subtle.verify(ECDSA, publicKey, signature, headBytes('witness', head));
  }
}
