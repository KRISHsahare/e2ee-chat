import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { type Config, LIMITS } from './config.ts';
import { transaction } from './database.ts';
import {
  CHALLENGE_BYTES,
  type OneTimePrekey,
  type Registration,
  type SignedPrekey,
} from './validation.ts';

type Bytes = Uint8Array<ArrayBuffer>;

const SESSION_TOKEN_BYTES = 32;
/** How exactly the last use of a login is known. Saves a write for every request. */
const LAST_USE_MS = 60_000;

export interface User {
  id: number;
  username: string;
  signingKey: Bytes;
}

export interface Session {
  id: string;
  tokenHash: string;
  userId: number;
  username: string;
  expiresAt: number;
}

export interface SessionSummary {
  id: string;
  tokenHash: string;
  createdAt: number;
  lastUsedAt: number;
}

export interface PublicKeys {
  userId: number;
  username: string;
  identityKey: Bytes;
  identityKeySignature: Bytes;
  signingKey: Bytes;
  signedPrekey: { keyId: number; createdAt: number | null; publicKey: Bytes; signature: Bytes };
}

export interface KeyBundle extends PublicKeys {
  /** Null when the user has none left. */
  oneTimePrekey: OneTimePrekey | null;
}

export interface QueuedMessage {
  seq: number;
  id: string;
  from: string;
  payload: Bytes;
  queuedAt: number;
}

/** A prekey was uploaded before, or the user already has too many. */
export class PrekeyRejectedError extends Error {
  override name = 'PrekeyRejectedError';
}

/** How many rows are deleted at once. Nothing else can happen meanwhile. */
const CLEANUP_BATCH = 500;

/** Every database query the server makes. */
export class Store {
  readonly #db: DatabaseSync;
  readonly #config: Pick<Config, 'messageLifetimeMs' | 'maxDatabaseBytes'>;

  constructor(db: DatabaseSync, config: Pick<Config, 'messageLifetimeMs' | 'maxDatabaseBytes'>) {
    this.#db = db;
    this.#config = config;
  }

  /** Whether there is no room for new messages and accounts. Costs the same at any size. */
  get isFull(): boolean {
    return this.usedBytes() >= this.#config.maxDatabaseBytes;
  }

  /** Space in the file that is free again after deleting does not count. */
  usedBytes(): number {
    const row = this.#db
      .prepare(
        `SELECT (page_count - freelist_count) * page_size AS n
         FROM pragma_page_count(), pragma_freelist_count(), pragma_page_size()`,
      )
      .get() as { n: number };
    return row.n;
  }

  /** How much there is of everything, for the metrics. */
  countAll() {
    const row = this.#db
      .prepare(
        `SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM messages) AS waiting,
           (SELECT min(queued_at) FROM messages) AS oldest`,
      )
      .get() as { users: number; waiting: number; oldest: number | null };
    const age = row.oldest === null ? 0 : Math.max(0, Date.now() - row.oldest) / 1000;
    const files = this.fileUsage();
    return {
      users: row.users,
      waiting_messages: row.waiting,
      oldest_message_seconds: age,
      files: files.count,
      files_bytes: files.bytes,
    };
  }

  /**
   * Deletes some of what is too old: messages, challenges and logins. Returns how many messages
   * that were, and whether there may be more.
   */
  deleteExpired(sessionIdleMs: number): { messages: number; hasMore: boolean } {
    const now = Date.now();
    this.#db.prepare('DELETE FROM login_challenges WHERE expires_at <= ?').run(now);
    this.#db
      .prepare('DELETE FROM sessions WHERE expires_at <= ? OR last_used_at <= ?')
      .run(now, now - sessionIdleMs);
    const { changes } = this.#db
      .prepare(
        `DELETE FROM messages WHERE seq IN (
           SELECT seq FROM messages WHERE queued_at <= ? ORDER BY queued_at LIMIT ?)`,
      )
      .run(now - this.#config.messageLifetimeMs, CLEANUP_BATCH);
    return { messages: Number(changes), hasMore: changes === CLEANUP_BATCH };
  }

  checkHealth(): void {
    this.#db.prepare('SELECT 1').get();
  }

  /** Saves a new user. Returns false if the username is taken. */
  createUser(registration: Registration): boolean {
    const { username, identityKey, identityKeySignature, signingKey, signedPrekey } = registration;
    return transaction(this.#db, () => {
      const isRetired = this.#db
        .prepare('SELECT 1 FROM retired_usernames WHERE username = ?')
        .get(username);
      if (isRetired) return false;
      const row = this.#db
        .prepare(
          `INSERT INTO users (username, identity_key, identity_key_signature, signing_key,
             signed_prekey_id, signed_prekey, signed_prekey_signature,
             signed_prekey_created_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (username) DO NOTHING RETURNING id`,
        )
        .get(
          username,
          identityKey,
          identityKeySignature,
          signingKey,
          signedPrekey.keyId,
          signedPrekey.publicKey,
          signedPrekey.signature,
          signedPrekey.createdAt ?? null,
          Date.now(),
        ) as { id: number } | undefined;
      if (!row) return false;
      this.#insertPrekeys(row.id, registration.oneTimePrekeys);
      return true;
    });
  }

  findUser(username: string): User | undefined {
    return this.#db
      .prepare('SELECT id, username, signing_key AS signingKey FROM users WHERE username = ?')
      .get(username) as User | undefined;
  }

  /**
   * Deletes a user with everything the server has about them, including what they sent that is
   * still waiting. Only the name stays, so that nobody else can register it. Returns the IDs of their
   * files, whose contents the caller has to delete.
   */
  deleteUser({ id, username }: User): string[] {
    return transaction(this.#db, () => {
      const files = this.#db.prepare('SELECT id FROM files WHERE owner_id = ?').all(id);
      for (const sql of [
        'DELETE FROM messages WHERE sender_id = ?1 OR recipient_id = ?1',
        'DELETE FROM sessions WHERE user_id = ?1',
        'DELETE FROM login_challenges WHERE user_id = ?1',
        'DELETE FROM one_time_prekeys WHERE user_id = ?1',
        'DELETE FROM files WHERE owner_id = ?1',
        'DELETE FROM users WHERE id = ?1',
      ]) {
        this.#db.prepare(sql).run(id);
      }
      this.#db
        .prepare('INSERT INTO retired_usernames (username) VALUES (?) ON CONFLICT DO NOTHING')
        .run(username);
      return files.map((file) => file['id'] as string);
    });
  }

  signedPrekeyId(userId: number): number | undefined {
    const row = this.#db
      .prepare('SELECT signed_prekey_id AS id FROM users WHERE id = ?')
      .get(userId) as { id: number } | undefined;
    return row?.id;
  }

  /** Returns false unless the ID is higher than the last, so an old prekey never comes back. */
  replaceSignedPrekey(
    userId: number,
    { keyId, createdAt, publicKey, signature }: SignedPrekey,
  ): boolean {
    const { changes } = this.#db
      .prepare(
        `UPDATE users SET signed_prekey_id = ?1, signed_prekey = ?2, signed_prekey_signature = ?3,
           signed_prekey_created_at = ?4
         WHERE id = ?5 AND signed_prekey_id < ?1`,
      )
      .run(keyId, publicKey, signature, createdAt, userId);
    return changes === 1;
  }

  /** Adds one-time prekeys. Throws PrekeyRejectedError and saves none if any is not allowed. */
  addPrekeys(userId: number, prekeys: OneTimePrekey[]): void {
    transaction(this.#db, () => {
      this.#insertPrekeys(userId, prekeys);
      if (this.countPrekeys(userId) > LIMITS.availablePrekeys) {
        throw new PrekeyRejectedError('Too many prekeys');
      }
    });
  }

  #insertPrekeys(userId: number, prekeys: OneTimePrekey[]): void {
    const { last } = this.#db
      .prepare('SELECT coalesce(max(key_id), 0) AS last FROM one_time_prekeys WHERE user_id = ?')
      .get(userId) as { last: number };
    if (prekeys.some(({ keyId }) => keyId <= last)) {
      throw new PrekeyRejectedError('Prekey IDs have to go up');
    }
    const insert = this.#db.prepare(
      `INSERT INTO one_time_prekeys (user_id, key_id, public_key) VALUES (?, ?, ?)
       ON CONFLICT DO NOTHING`,
    );
    for (const { keyId, publicKey } of prekeys) {
      if (insert.run(userId, keyId, publicKey).changes === 0) {
        throw new PrekeyRejectedError('Prekey was already uploaded');
      }
    }
    // The last one always stays, so an ID never comes back, however long ago it was used.
    this.#db
      .prepare(
        `DELETE FROM one_time_prekeys WHERE user_id = ?1 AND issued = 1 AND key_id <= (
           SELECT max(key_id) FROM one_time_prekeys WHERE user_id = ?1) - ?2`,
      )
      .run(userId, LIMITS.rememberedPrekeys);
  }

  countPrekeys(userId: number): number {
    const row = this.#db
      .prepare('SELECT count(*) AS n FROM one_time_prekeys WHERE user_id = ? AND issued = 0')
      .get(userId) as { n: number };
    return row.n;
  }

  /**
   * Reads a user's keys and, if asked to, uses up one of their one-time prekeys, in a single
   * transaction.
   */
  takeKeyBundle(username: string, withOneTimePrekey: boolean): KeyBundle | undefined {
    return transaction(this.#db, () => {
      const keys = this.publicKeys(username);
      if (!keys) return undefined;
      const oneTimePrekey = withOneTimePrekey ? this.#takePrekey(keys.userId) : undefined;
      return { ...keys, oneTimePrekey: oneTimePrekey ?? null };
    });
  }

  /** The keys that stay the same for everyone who asks. */
  publicKeys(username: string): PublicKeys | undefined {
    const user = this.#db
      .prepare(
        `SELECT id, identity_key AS identityKey, identity_key_signature AS identityKeySignature,
           signing_key AS signingKey, signed_prekey_id AS keyId, signed_prekey AS publicKey,
           signed_prekey_signature AS signature, signed_prekey_created_at AS createdAt
         FROM users WHERE username = ?`,
      )
      .get(username) as
      (Omit<PublicKeys, 'userId' | 'signedPrekey'> & PublicKeys['signedPrekey'] & User) | undefined;
    if (!user) return undefined;
    const { identityKey, identityKeySignature, signingKey } = user;
    const { keyId, createdAt, publicKey, signature } = user;
    return {
      userId: user.id,
      username,
      identityKey,
      identityKeySignature,
      signingKey,
      signedPrekey: { keyId, createdAt, publicKey, signature },
    };
  }

  #takePrekey(userId: number): OneTimePrekey | undefined {
    return this.#db
      .prepare(
        `UPDATE one_time_prekeys SET issued = 1
         WHERE user_id = ?1 AND key_id = (
           SELECT min(key_id) FROM one_time_prekeys WHERE user_id = ?1 AND issued = 0)
         RETURNING key_id AS keyId, public_key AS publicKey`,
      )
      .get(userId) as OneTimePrekey | undefined;
  }

  createChallenge(userId: number, lifetimeMs: number): { challenge: Bytes; expiresAt: number } {
    const now = Date.now();
    const challenge = new Uint8Array(randomBytes(CHALLENGE_BYTES));
    const expiresAt = now + lifetimeMs;
    this.#db.prepare('DELETE FROM login_challenges WHERE expires_at <= ?').run(now);
    this.#db
      .prepare('INSERT INTO login_challenges (challenge, user_id, expires_at) VALUES (?, ?, ?)')
      .run(challenge, userId, expiresAt);
    return { challenge, expiresAt };
  }

  /** Deletes a challenge and returns whether it was valid. A second attempt always fails. */
  useChallenge(userId: number, challenge: Bytes): boolean {
    const row = this.#db
      .prepare(
        'DELETE FROM login_challenges WHERE challenge = ? AND user_id = ? RETURNING expires_at',
      )
      .get(challenge, userId) as { expires_at: number } | undefined;
    return row !== undefined && row.expires_at > Date.now();
  }

  /** Creates a session and returns its token. The token itself is not stored. */
  createSession(userId: number, lifetimeMs: number, idleMs: number): { id: string; token: string } {
    const now = Date.now();
    const id = randomUUID();
    const token = randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
    this.#db
      .prepare('DELETE FROM sessions WHERE expires_at <= ? OR last_used_at <= ?')
      .run(now, now - idleMs);
    this.#db
      .prepare(
        `INSERT INTO sessions (token_hash, id, user_id, created_at, last_used_at, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?4, ?5)`,
      )
      .run(hashToken(token), id, userId, now, now + lifetimeMs);
    return { id, token };
  }

  /** Finds the session for a token, and records that it was used. */
  findSession(token: string, idleMs: number): Session | undefined {
    const tokenHash = hashToken(token);
    const now = Date.now();
    const row = this.#db
      .prepare(
        `SELECT sessions.id AS id, user_id AS userId, username, expires_at AS expiresAt
         FROM sessions JOIN users ON users.id = user_id
         WHERE token_hash = ? AND expires_at > ? AND last_used_at > ?`,
      )
      .get(tokenHash, now, now - idleMs) as Omit<Session, 'tokenHash'> | undefined;
    if (!row) return undefined;
    const session = { ...row, tokenHash: tokenHash.toString('hex') };
    this.touchSession(session);
    return session;
  }

  touchSession({ tokenHash }: Session): void {
    const now = Date.now();
    this.#db
      .prepare('UPDATE sessions SET last_used_at = ? WHERE token_hash = ? AND last_used_at <= ?')
      .run(now, Buffer.from(tokenHash, 'hex'), now - LAST_USE_MS);
  }

  /** A user's logins that still work, newest first. */
  sessionsOf(userId: number, idleMs: number): SessionSummary[] {
    const now = Date.now();
    const rows = this.#db
      .prepare(
        `SELECT id, token_hash AS tokenHash, created_at AS createdAt, last_used_at AS lastUsedAt
         FROM sessions WHERE user_id = ? AND expires_at > ? AND last_used_at > ?
         ORDER BY created_at DESC`,
      )
      .all(userId, now, now - idleMs) as unknown as (Omit<SessionSummary, 'tokenHash'> & {
      tokenHash: Bytes;
    })[];
    return rows.map((row) => ({ ...row, tokenHash: Buffer.from(row.tokenHash).toString('hex') }));
  }

  deleteSession({ tokenHash }: Pick<Session, 'tokenHash'>): void {
    this.#db
      .prepare('DELETE FROM sessions WHERE token_hash = ?')
      .run(Buffer.from(tokenHash, 'hex'));
  }

  /**
   * Blocks a user, and deletes what they sent that is still waiting. Returns false if there are too
   * many blocked users.
   */
  block(userId: number, blockedId: number): boolean {
    return transaction(this.#db, () => {
      this.#db
        .prepare(
          `INSERT INTO blocks (user_id, blocked_id)
           SELECT ?1, ?2 WHERE (SELECT count(*) FROM blocks WHERE user_id = ?1) < ?3
           ON CONFLICT DO NOTHING`,
        )
        .run(userId, blockedId, LIMITS.blockedUsers);
      const isBlocked = this.#db
        .prepare('SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = ?')
        .get(userId, blockedId);
      if (!isBlocked) return false;
      this.#db
        .prepare('DELETE FROM messages WHERE recipient_id = ? AND sender_id = ?')
        .run(userId, blockedId);
      return true;
    });
  }

  unblock(userId: number, blockedId: number): void {
    this.#db
      .prepare('DELETE FROM blocks WHERE user_id = ? AND blocked_id = ?')
      .run(userId, blockedId);
  }

  /** Whether either of two users has blocked the other. */
  isBlockedBetween(userId: number, otherId: number): boolean {
    const row = this.#db
      .prepare(
        `SELECT 1 FROM blocks
         WHERE (user_id = ?1 AND blocked_id = ?2) OR (user_id = ?2 AND blocked_id = ?1)`,
      )
      .get(userId, otherId);
    return row !== undefined;
  }

  /** Queues a message, or returns undefined if the sender or everyone has too much waiting. */
  queueMessage(
    senderId: number,
    recipientId: number,
    payload: Bytes,
  ): { id: string; expiresAt: number } | undefined {
    if (this.isFull) return undefined;
    const waiting = this.#db
      .prepare(
        `SELECT count(*) AS toAll, total(recipient_id = ?2) AS toOne,
           total(length(payload)) AS bytes
         FROM messages WHERE sender_id = ?1`,
      )
      .get(senderId, recipientId) as { toAll: number; toOne: number; bytes: number };
    if (
      waiting.toOne >= LIMITS.queuedPerPair ||
      waiting.toAll >= LIMITS.queuedPerSender ||
      waiting.bytes + payload.length > LIMITS.queuedBytesPerSender
    ) {
      return undefined;
    }
    const id = randomUUID();
    const now = Date.now();
    this.#db
      .prepare(
        `INSERT INTO messages (id, sender_id, recipient_id, payload, queued_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, senderId, recipientId, payload, now);
    return { id, expiresAt: now + this.#config.messageLifetimeMs };
  }

  /** Reads a user's waiting messages, oldest first, starting after a position. */
  waitingMessages(recipientId: number, afterSeq: number, limit: number): QueuedMessage[] {
    return this.#db
      .prepare(
        `SELECT seq, messages.id AS id, username AS "from", payload, queued_at AS queuedAt
         FROM messages JOIN users ON users.id = sender_id
         WHERE recipient_id = ? AND seq > ? AND queued_at > ? ORDER BY seq LIMIT ?`,
      )
      .all(
        recipientId,
        afterSeq,
        Date.now() - this.#config.messageLifetimeMs,
        limit,
      ) as unknown as QueuedMessage[];
  }

  /** Deletes a delivered message and returns whether it existed. Only its recipient can do this. */
  deleteMessage(recipientId: number, id: string): boolean {
    const { changes } = this.#db
      .prepare('DELETE FROM messages WHERE id = ? AND recipient_id = ?')
      .run(id, recipientId);
    return changes === 1;
  }

  addFile(id: string, ownerId: number, size: number): void {
    this.#db
      .prepare('INSERT INTO files (id, owner_id, size, uploaded_at) VALUES (?, ?, ?, ?)')
      .run(id, ownerId, size, Date.now());
  }

  findFile(id: string): { ownerId: number; size: number; uploadedAt: number } | undefined {
    return this.#db
      .prepare(
        'SELECT owner_id AS ownerId, size, uploaded_at AS uploadedAt FROM files WHERE id = ?',
      )
      .get(id) as { ownerId: number; size: number; uploadedAt: number } | undefined;
  }

  /** Uploaded again, so it is kept as long as if it were new. */
  renewFile(id: string): void {
    this.#db.prepare('UPDATE files SET uploaded_at = ? WHERE id = ?').run(Date.now(), id);
  }

  /** How much one user stores, or everyone together. */
  fileUsage(ownerId?: number): { count: number; bytes: number } {
    const sql = 'SELECT count(*) AS count, total(size) AS bytes FROM files';
    const row =
      ownerId === undefined
        ? this.#db.prepare(sql).get()
        : this.#db.prepare(`${sql} WHERE owner_id = ?`).get(ownerId);
    return row as { count: number; bytes: number };
  }

  /** Forgets a file, and returns whether it was there. Only its owner can do this. */
  deleteFile(id: string, ownerId: number): boolean {
    const { changes } = this.#db
      .prepare('DELETE FROM files WHERE id = ? AND owner_id = ?')
      .run(id, ownerId);
    return changes === 1;
  }

  /** Forgets some of the files from before a time. The caller has to delete the contents. */
  deleteExpiredFiles(before: number): { ids: string[]; hasMore: boolean } {
    const rows = this.#db
      .prepare(
        `DELETE FROM files WHERE id IN (
           SELECT id FROM files WHERE uploaded_at <= ? ORDER BY uploaded_at LIMIT ?) RETURNING id`,
      )
      .all(before, CLEANUP_BATCH);
    return { ids: rows.map(({ id }) => id as string), hasMore: rows.length === CLEANUP_BATCH };
  }
}

function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
