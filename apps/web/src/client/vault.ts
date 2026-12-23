/** Turns the encryption of stored data on and off, and opens it with the passphrase. */
import { DecryptionError, changePassphrase, createVault, openVault } from '@e2ee-chat/crypto';
import type { IDBPDatabase } from 'idb';
import { LockedError, WrongPassphraseError } from './errors.ts';
import { STORES, type Schema, type StoreName, type StoredVault } from './schema.ts';
import type { WriteTransaction } from './schema.ts';
import { type Cipher, SEALED_STORES, startTransaction } from './sealed.ts';

const VAULT_KEY = 'vault';
/** Records converted in one transaction. Others can use the database in between. */
const BATCH = 200;

export class Vault {
  readonly #db: IDBPDatabase<Schema>;
  readonly #checkOwner: (tx: WriteTransaction) => Promise<void>;
  #stored: StoredVault | undefined;
  #cipher: Cipher | null = null;

  private constructor(
    db: IDBPDatabase<Schema>,
    checkOwner: (tx: WriteTransaction) => Promise<void>,
    stored: StoredVault | undefined,
  ) {
    this.#db = db;
    this.#checkOwner = checkOwner;
    this.#stored = stored;
  }

  /** The function throws if another tab has taken over the database. */
  static async load(
    db: IDBPDatabase<Schema>,
    checkOwner: (tx: WriteTransaction) => Promise<void>,
  ): Promise<Vault> {
    return new Vault(db, checkOwner, await db.get('vault', VAULT_KEY));
  }

  get exists(): boolean {
    return this.#stored !== undefined;
  }

  get isLocked(): boolean {
    return this.exists && this.#cipher === null;
  }

  begin(stores: readonly StoreName[], mode: 'readonly' | 'readwrite'): WriteTransaction {
    if (this.isLocked) throw new LockedError('The app is locked');
    return startTransaction(this.#db, this.#cipher, stores, mode);
  }

  /** Encrypts everything stored so far, and all that follows. */
  async enable(passphrase: string): Promise<void> {
    if (this.exists) throw new Error('There is a passphrase already');
    const { key, wrapped } = await createVault(passphrase);
    // Saved before anything is encrypted, or a crash could leave data without its key.
    await this.#save({ wrapped, state: 'sealing', failedAttempts: 0 });
    this.#cipher = { key, seals: true, acceptsPlain: true };
    await this.#finish();
  }

  /** Decrypts everything again, and forgets the passphrase. */
  async disable(passphrase: string): Promise<void> {
    const stored = this.#required();
    const key = await refuseWrong(openVault(passphrase, stored.wrapped));
    await this.#save({ ...stored, state: 'opening' });
    this.#cipher = { key, seals: false, acceptsPlain: true };
    await this.#finish();
  }

  /** Returns how many wrong passphrases were tried before this one. */
  async unlock(passphrase: string): Promise<number> {
    const stored = this.#required();
    let key: CryptoKey;
    try {
      key = await refuseWrong(openVault(passphrase, stored.wrapped));
    } catch (error) {
      if (error instanceof WrongPassphraseError) {
        await this.#save({ ...stored, failedAttempts: stored.failedAttempts + 1 });
      }
      throw error;
    }
    const { state, failedAttempts } = stored;
    if (failedAttempts > 0) await this.#save({ ...stored, failedAttempts: 0 });
    this.#cipher = { key, seals: state !== 'opening', acceptsPlain: state !== 'ready' };
    await this.#finish();
    return failedAttempts;
  }

  /** Throws if this is not the passphrase. */
  async confirm(passphrase: string): Promise<void> {
    await refuseWrong(openVault(passphrase, this.#required().wrapped));
  }

  async change(oldPassphrase: string, newPassphrase: string): Promise<void> {
    const stored = this.#required();
    const wrapped = await refuseWrong(
      changePassphrase(oldPassphrase, newPassphrase, stored.wrapped),
    );
    await this.#save({ ...stored, wrapped });
  }

  #required(): StoredVault {
    if (!this.#stored) throw new Error('There is no passphrase');
    return this.#stored;
  }

  /** Completes what was started, also after a crash. */
  async #finish(): Promise<void> {
    const stored = this.#required();
    if (stored.state === 'ready') return;
    for (const store of SEALED_STORES) await this.#convert(store as 'messages');
    if (stored.state === 'opening') {
      await this.#save(undefined);
      this.#cipher = null;
      return;
    }
    await this.#save({ ...stored, state: 'ready', failedAttempts: 0 });
    if (this.#cipher) this.#cipher = { ...this.#cipher, acceptsPlain: false };
  }

  /** Reads every record and writes it again, in the new form. All stores work the same way. */
  async #convert(name: 'messages'): Promise<void> {
    let after: number | undefined;
    for (;;) {
      const tx = this.begin(STORES, 'readwrite');
      await this.#checkOwner(tx);
      const store = tx.objectStore(name);
      const range = after === undefined ? undefined : IDBKeyRange.lowerBound(after, true);
      const keys = await store.getAllKeys(range, BATCH);
      const values = await store.getAll(range, BATCH);
      const hasOwnKeys = (name as string) !== 'settings';
      await Promise.all(
        values.map((value, index) => store.put(value, hasOwnKeys ? undefined : keys[index])),
      );
      await tx.done;
      if (keys.length < BATCH) return;
      after = keys.at(-1);
    }
  }

  async #save(stored: StoredVault | undefined): Promise<void> {
    const tx = startTransaction(this.#db, null, ['vault'], 'readwrite');
    await this.#checkOwner(tx);
    if (stored) await tx.objectStore('vault').put(stored, VAULT_KEY);
    else await tx.objectStore('vault').delete(VAULT_KEY);
    await tx.done;
    this.#stored = stored;
  }
}

async function refuseWrong<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof DecryptionError) throw new WrongPassphraseError('Wrong passphrase');
    throw error;
  }
}
