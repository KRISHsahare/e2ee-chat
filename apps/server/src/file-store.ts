import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { type Config, LIMITS } from './config.ts';
import type { Store } from './store.ts';

/** The names of our files. Nothing else in the folder is ever touched. */
const OUR_FILE = /^([0-9a-f]{64})(\.part)?$/;

export type UploadProblem = 'too_many_uploads' | 'quota_exceeded' | 'server_full' | 'id_taken';

/**
 * Encrypted files, which are too large for messages. They lie in a folder under their ID, and the
 * database knows who uploaded them. The server never sees a name, a type or a key.
 */
export class FileStore {
  readonly #folder: string;
  readonly #store: Store;
  readonly #config: Config;
  /** Sizes of the uploads that are running, for each user. They count as if they were done. */
  readonly #running = new Map<number, number[]>();
  readonly #open = new Set<string>();

  constructor(folder: string, store: Store, config: Config) {
    this.#folder = folder;
    this.#store = store;
    this.#config = config;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    this.#deleteLeftovers();
  }

  /**
   * Stores a file, and returns until when it is kept, or why it is refused. Repeating an upload
   * whose answer was lost only starts that time again. Rejects if the upload is interrupted, and
   * then nothing of it stays.
   */
  async save(
    id: string,
    ownerId: number,
    size: number,
    content: Readable,
  ): Promise<{ expiresAt: number } | UploadProblem> {
    const expiresAt = Date.now() + this.#config.messageLifetimeMs;
    const existing = this.#store.findFile(id);
    if (existing) {
      if (existing.ownerId !== ownerId) return 'id_taken';
      this.#store.renewFile(id);
      return { expiresAt };
    }
    const running = this.#running.get(ownerId) ?? [];
    if (running.length >= LIMITS.uploadsAtOnce || this.#open.has(id)) return 'too_many_uploads';
    const used = this.#store.fileUsage(ownerId);
    if (
      used.count + running.length >= LIMITS.filesPerUser ||
      used.bytes + sum(running) + size > LIMITS.fileBytesPerUser
    ) {
      return 'quota_exceeded';
    }
    const total = this.#store.fileUsage().bytes + sum([...this.#running.values()].flat());
    if (total + size > this.#config.maxFilesBytes) return 'server_full';

    // Everything above happens at once, so uploads at the same moment cannot exceed the limits.
    this.#running.set(ownerId, [...running, size]);
    this.#open.add(id);
    const path = join(this.#folder, id);
    const part = `${path}.part`;
    try {
      await pipeline(content, createWriteStream(part, { mode: 0o600, flush: true }));
      await rename(part, path);
      this.#store.addFile(id, ownerId, size);
      return { expiresAt };
    } catch (error) {
      await rm(part, { force: true });
      await rm(path, { force: true });
      throw error;
    } finally {
      const left = [...(this.#running.get(ownerId) ?? [])];
      left.splice(left.indexOf(size), 1);
      if (left.length > 0) this.#running.set(ownerId, left);
      else this.#running.delete(ownerId);
      this.#open.delete(id);
    }
  }

  /** The size of a file, or undefined if there is none or the token does not belong to it. */
  find(id: string, token: Buffer): number | undefined {
    if (createHash('sha256').update(token).digest('hex') !== id) return undefined;
    const file = this.#store.findFile(id);
    return file && file.uploadedAt > this.#oldest() ? file.size : undefined;
  }

  async send(id: string, target: Writable): Promise<void> {
    await pipeline(createReadStream(join(this.#folder, id)), target);
  }

  /** Returns false if the user has no such file. */
  async delete(id: string, ownerId: number): Promise<boolean> {
    if (!this.#store.deleteFile(id, ownerId)) return false;
    await this.deleteContents([id]);
    return true;
  }

  /** Deletes some of the files that are too old. Returns how many, and whether there may be more. */
  deleteExpired(): { files: number; hasMore: boolean } {
    const { ids, hasMore } = this.#store.deleteExpiredFiles(this.#oldest());
    void this.deleteContents(ids);
    return { files: ids.length, hasMore };
  }

  async deleteContents(ids: string[]): Promise<void> {
    // What cannot be deleted now is deleted at the next start, because no user has it any more.
    await Promise.allSettled(ids.map((id) => rm(join(this.#folder, id), { force: true })));
  }

  #oldest(): number {
    return Date.now() - this.#config.messageLifetimeMs;
  }

  /** What a crash left behind. */
  #deleteLeftovers(): void {
    for (const name of readdirSync(this.#folder)) {
      const [, id, isPart] = OUR_FILE.exec(name) ?? [];
      if (id !== undefined && (isPart !== undefined || !this.#store.findFile(id))) {
        rmSync(join(this.#folder, name), { force: true });
      }
    }
  }
}

const sum = (sizes: number[]) => sizes.reduce((total, size) => total + size, 0);
