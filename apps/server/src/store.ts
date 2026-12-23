import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { LIMITS } from './config.ts';
import { transaction } from './database.ts';
import { CHALLENGE_BYTES, type OneTimePrekey, type Registration } from './validation.ts';

type Bytes = Uint8Array<ArrayBuffer>;

const SESSION_TOKEN_BYTES = 32;

export interface User {
  id: number;
  username: string;
  signingKey: Bytes;
}

export interface Session {
  tokenHash: string;
  userId: number;
  username: string;
  expiresAt: number;
}

export interface KeyBundle {
  userId: number;
  username: string;
  identityKey: Bytes;
  identityKeySignature: Bytes;
  signingKey: Bytes;
  signedPrekey: { keyId: number; publicKey: Bytes; signature: Bytes };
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

/** Every database query the server makes. */
export class Store {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  checkHealth(): void {
    this.#db.prepare('SELECT 1').get();
  }

  /** Saves a new user. Returns false if the username is taken. */
  createUser(registration: Registration): boolean {
    const { username, identityKey, identityKeySignature, signingKey, signedPrekey } = registration;
    return transaction(this.#db, () => {
      const row = this.#db
        .prepare(
          `INSERT INTO users (username, identity_key, identity_key_signature, signing_key,
             signed_prekey_id, signed_prekey, signed_prekey_signature, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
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
    const insert = this.#db.prepare(
      `INSERT INTO one_time_prekeys (user_id, key_id, public_key) VALUES (?, ?, ?)
       ON CONFLICT DO NOTHING`,
    );
    for (const { keyId, publicKey } of prekeys) {
      if (insert.run(userId, keyId, publicKey).changes === 0) {
        throw new PrekeyRejectedError('Prekey was already uploaded');
      }
    }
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
      const user = this.#db
        .prepare(
          `SELECT id, identity_key AS identityKey, identity_key_signature AS identityKeySignature,
             signing_key AS signingKey, signed_prekey_id AS keyId, signed_prekey AS publicKey,
             signed_prekey_signature AS signature
           FROM users WHERE username = ?`,
        )
        .get(username) as
        | (Omit<KeyBundle, 'userId' | 'signedPrekey' | 'oneTimePrekey'> &
            KeyBundle['signedPrekey'] &
            User)
        | undefined;
      if (!user) return undefined;

      const oneTimePrekey = withOneTimePrekey ? this.#takePrekey(user.id) : undefined;

      const { identityKey, identityKeySignature, signingKey, keyId, publicKey, signature } = user;
      return {
        userId: user.id,
        username,
        identityKey,
        identityKeySignature,
        signingKey,
        signedPrekey: { keyId, publicKey, signature },
        oneTimePrekey: oneTimePrekey ?? null,
      };
    });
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
  createSession(userId: number, lifetimeMs: number): string {
    const now = Date.now();
    const token = randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
    this.#db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
    this.#db
      .prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .run(hashToken(token), userId, now + lifetimeMs);
    return token;
  }

  findSession(token: string): Session | undefined {
    const tokenHash = hashToken(token);
    const row = this.#db
      .prepare(
        `SELECT user_id AS userId, username, expires_at AS expiresAt
         FROM sessions JOIN users ON users.id = user_id
         WHERE token_hash = ? AND expires_at > ?`,
      )
      .get(tokenHash, Date.now()) as Omit<Session, 'tokenHash'> | undefined;
    return row && { ...row, tokenHash: tokenHash.toString('hex') };
  }

  deleteSession(session: Session): void {
    this.#db
      .prepare('DELETE FROM sessions WHERE token_hash = ?')
      .run(Buffer.from(session.tokenHash, 'hex'));
  }

  /** Queues a message and returns its ID, or undefined if the sender has too many waiting. */
  queueMessage(senderId: number, recipientId: number, payload: Bytes): string | undefined {
    const id = randomUUID();
    const { changes } = this.#db
      .prepare(
        `INSERT INTO messages (id, sender_id, recipient_id, payload, queued_at)
         SELECT ?1, ?2, ?3, ?4, ?5
         WHERE (SELECT count(*) FROM messages WHERE recipient_id = ?3 AND sender_id = ?2) < ?6`,
      )
      .run(id, senderId, recipientId, payload, Date.now(), LIMITS.queuedPerSender);
    return changes === 0 ? undefined : id;
  }

  /** Reads a user's waiting messages, oldest first, starting after a position. */
  waitingMessages(recipientId: number, afterSeq: number, limit: number): QueuedMessage[] {
    return this.#db
      .prepare(
        `SELECT seq, messages.id AS id, username AS "from", payload, queued_at AS queuedAt
         FROM messages JOIN users ON users.id = sender_id
         WHERE recipient_id = ? AND seq > ? ORDER BY seq LIMIT ?`,
      )
      .all(recipientId, afterSeq, limit) as unknown as QueuedMessage[];
  }

  /** Deletes a delivered message and returns whether it existed. Only its recipient can do this. */
  deleteMessage(recipientId: number, id: string): boolean {
    const { changes } = this.#db
      .prepare('DELETE FROM messages WHERE id = ? AND recipient_id = ?')
      .run(id, recipientId);
    return changes === 1;
  }
}

function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
