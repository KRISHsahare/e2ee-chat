/**
 * Encrypts records on their way into the database, and decrypts them on the way out. The rest of
 * the app sees the same stores as without encryption.
 *
 * The browser ends a transaction as soon as it has nothing to do, and encrypting takes a moment. So
 * while that runs, the transaction is kept busy with small requests. Dexie.waitFor does the same.
 */
import { DecryptionError, decrypt, encrypt } from '@e2ee-chat/crypto';
import type { IDBPDatabase, IDBPIndex, IDBPObjectStore, IDBPTransaction, IndexNames } from 'idb';
import { fromBase64, toBase64 } from './encoding.ts';
import type { Schema, StoreName, WriteTransaction } from './schema.ts';

export interface Cipher {
  key: CryptoKey;
  /** False while encryption is being turned off. */
  seals: boolean;
  /** Only while it is being turned on or off. Otherwise someone could slip records in. */
  acceptsPlain: boolean;
}

/**
 * What stays readable, because the database finds and sorts records by it. It is authenticated
 * together with the name of the store, so records cannot take each other's place. The stores that
 * are missing here hold private keys, which cannot be encrypted, files that already are, or only IDs.
 */
const CLEAR_FIELDS = {
  messages: ['seq', 'peer', 'id', 'isPinned'],
  conversations: ['peer'],
  outbox: ['seq'],
  contacts: ['username'],
  people: ['username'],
  groups: ['id'],
  settings: [],
  early: ['seq', 'chat', 'id'],
  held: ['seq', 'group'],
  events: ['seq'],
  timers: ['chat'],
  later: ['seq'],
  drafts: ['chat'],
} as const satisfies Partial<Record<StoreName, readonly string[]>>;

export type SealedName = keyof typeof CLEAR_FIELDS;
export const SEALED_STORES = Object.keys(CLEAR_FIELDS) as SealedName[];

type Fields = Record<string, unknown>;
interface Sealed extends Fields {
  sealed: { iv: Uint8Array<ArrayBuffer>; ciphertext: Uint8Array<ArrayBuffer> };
}
type RawTransaction = IDBPTransaction<Schema, StoreName[], 'readwrite'>;
type RawStore = IDBPObjectStore<Schema, StoreName[], 'messages', 'readwrite'>;
type RawIndex = IDBPIndex<Schema, StoreName[], 'messages', 'byPeer', 'readwrite'>;

/** The largest that IndexedDB allows. Chrome does not take undefined for "all". */
export const NO_LIMIT = 2 ** 32 - 1;

const isSealed = (record: object): record is Sealed => 'sealed' in record;

/** Starts a transaction whose records are encrypted with the cipher, if there is one. */
export function startTransaction(
  db: IDBPDatabase<Schema>,
  cipher: Cipher | null,
  stores: readonly StoreName[],
  mode: 'readonly' | 'readwrite',
): WriteTransaction {
  const tx = db.transaction(
    // Keeping it busy needs a store that is always there.
    [...new Set<StoreName>([...stores, 'owner'])],
    mode,
    // Waits until data is really on disk. The server deletes its copy after we confirm.
    mode === 'readwrite' ? { durability: 'strict' } : {},
  ) as RawTransaction;
  // Reads get the same type, so that the steps shared by both do not need two versions.
  return (cipher ? new SealedTransaction(tx, cipher) : tx) as unknown as WriteTransaction;
}

class SealedTransaction {
  readonly #tx: RawTransaction;
  readonly #cipher: Cipher;
  /** The request that keeps the transaction open. Shared, so many records cost no more than one. */
  #beat: Promise<unknown> | undefined;

  constructor(tx: RawTransaction, cipher: Cipher) {
    this.#tx = tx;
    this.#cipher = cipher;
  }

  get done(): Promise<void> {
    return this.#tx.done;
  }

  objectStore(name: StoreName): unknown {
    const store = this.#tx.objectStore(name);
    if (!(name in CLEAR_FIELDS)) return store;
    return new SealedStore(this, store as unknown as RawStore, name as SealedName);
  }

  async seal(store: SealedName, value: Fields): Promise<Fields> {
    const { key, seals } = this.#cipher;
    if (!seals) return value;
    const clear = clearPart(store, value);
    const sealed = await this.#keepOpen(encrypt(key, encode(value), context(store, clear)));
    return { ...clear, sealed };
  }

  async open(store: SealedName, records: Fields[]): Promise<Fields[]> {
    const { key, acceptsPlain } = this.#cipher;
    return this.#keepOpen(
      Promise.all(
        records.map(async (record) => {
          if (isSealed(record)) {
            return decode(await decrypt(key, record.sealed, context(store, record)));
          }
          if (!acceptsPlain) throw new DecryptionError('A stored record is not encrypted');
          return record;
        }),
      ),
    );
  }

  async #keepOpen<T>(work: Promise<T>): Promise<T> {
    const state = { isBusy: true };
    const finish = () => (state.isBusy = false);
    work.then(finish, finish);
    while (state.isBusy) await this.#nextBeat();
    try {
      return await work;
    } catch (error) {
      // All or nothing, also when a record was damaged.
      this.#tx.done.catch(() => undefined);
      this.#tx.abort();
      throw error;
    }
  }

  #nextBeat(): Promise<unknown> {
    if (!this.#beat) {
      this.#beat = this.#tx.objectStore('owner').getKey('owner');
      const clear = () => (this.#beat = undefined);
      this.#beat.then(clear, clear);
    }
    return this.#beat;
  }
}

class SealedStore {
  readonly #tx: SealedTransaction;
  readonly #store: RawStore;
  readonly #name: SealedName;
  readonly delete: RawStore['delete'];
  readonly clear: RawStore['clear'];
  readonly count: RawStore['count'];
  readonly getKey: RawStore['getKey'];
  readonly getAllKeys: RawStore['getAllKeys'];
  readonly openKeyCursor: RawStore['openKeyCursor'];

  constructor(tx: SealedTransaction, store: RawStore, name: SealedName) {
    this.#tx = tx;
    this.#store = store;
    this.#name = name;
    // Exactly the arguments given: Chrome does not take undefined for one that was left out.
    this.delete = (key) => store.delete(key);
    this.clear = () => store.clear();
    this.count = (...args) => store.count(...args);
    this.getKey = (query) => store.getKey(query);
    this.getAllKeys = (...args) => store.getAllKeys(...args);
    this.openKeyCursor = (...args) => store.openKeyCursor(...args);
  }

  async get(key: number): Promise<Fields | undefined> {
    return this.#openOne(await this.#store.get(key));
  }

  async getAll(...args: [query?: IDBKeyRange, count?: number]): Promise<Fields[]> {
    return this.#open(await this.#store.getAll(...args));
  }

  async put(value: Fields, key?: number): Promise<number> {
    return this.#store.put((await this.#tx.seal(this.#name, value)) as never, key);
  }

  async add(value: Fields, key?: number): Promise<number> {
    const [keyField] = CLEAR_FIELDS[this.#name];
    if (keyField === 'seq' && value['seq'] === undefined) {
      // The number is authenticated too, so it has to be known before encrypting.
      const seq = await this.#store.add(clearPart(this.#name, value) as never);
      await this.put({ ...value, seq });
      return seq;
    }
    return this.#store.add((await this.#tx.seal(this.#name, value)) as never, key);
  }

  index(name: IndexNames<Schema, 'messages'>) {
    const index = this.#store.index(name) as unknown as RawIndex;
    return {
      get: async (query: [string, number]) => this.#openOne(await index.get(query)),
      getAll: async (
        query?: IDBKeyRange,
        count = NO_LIMIT,
        isWanted: (clear: Fields) => boolean = () => true,
      ) => this.#open((await index.getAll(query, count)).filter((one) => isWanted({ ...one }))),
      getKey: (query: IDBKeyRange) => index.getKey(query),
      getAllKeys: (...args: [query?: IDBKeyRange, count?: number]) => index.getAllKeys(...args),
      count: (query?: IDBKeyRange) => index.count(query),
      openKeyCursor: (query?: IDBKeyRange, direction?: IDBCursorDirection) =>
        index.openKeyCursor(query, direction),
    };
  }

  async #openOne(record: object | undefined): Promise<Fields | undefined> {
    return record && (await this.#open([record]))[0];
  }

  #open(records: object[]): Promise<Fields[]> {
    return this.#tx.open(this.#name, records as Fields[]);
  }
}

function clearPart(store: SealedName, value: Fields): Fields {
  const present = CLEAR_FIELDS[store].filter((field) => value[field] !== undefined);
  return Object.fromEntries(present.map((field) => [field, value[field]]));
}

/** What the encryption is bound to. A list of fixed length, so it can only be read in one way. */
function context(store: SealedName, record: Fields) {
  const fields = CLEAR_FIELDS[store].map((field) => record[field] ?? null);
  return new TextEncoder().encode(JSON.stringify(['e2ee-chat/v1/record', store, ...fields]));
}

const encode = (value: Fields) => new TextEncoder().encode(toJson(value));
const decode = (bytes: Uint8Array) => fromJson(new TextDecoder().decode(bytes)) as Fields;

/** JSON has no bytes, so they are written as Base64. */
export const toJson = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item instanceof Uint8Array ? { $bytes: toBase64(item as Uint8Array<ArrayBuffer>) } : item,
  );

export const fromJson = (json: string): unknown =>
  JSON.parse(json, (_key, item: unknown) =>
    typeof item === 'object' && item !== null && '$bytes' in item && typeof item.$bytes === 'string'
      ? fromBase64(item.$bytes)
      : item,
  );
