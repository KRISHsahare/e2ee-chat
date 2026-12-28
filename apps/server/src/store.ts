import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { statfsSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { type Config, LIMITS } from './config.ts';
import { transaction } from './database.ts';
import { deviceIdOf, deviceListHash } from './device-list.ts';
import type { PushKind } from './push.ts';
import {
  CHALLENGE_BYTES,
  type DeviceList,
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
  /** Of the account. The first device has the same. */
  identityKey: Bytes;
  signingKey: Bytes;
}

/** A device that can be used: it is in the newest list, or the only one of its account. */
export interface Device {
  id: number;
  signingKey: Bytes;
}

export interface DeviceSummary {
  id: number;
  publicId: string;
  isFirst: boolean;
  /** Whether it has uploaded a prekey, without which nobody can write to it. */
  isReady: boolean;
  oneTimePrekeysRemaining: number;
}

export interface SignedDeviceList {
  number: number;
  body: string;
  signature: Bytes;
}

export type DeviceListProblem =
  'outdated_list' | 'device_removed' | 'too_many_devices' | 'server_full';

export interface Session {
  id: string;
  tokenHash: string;
  userId: number;
  username: string;
  deviceId: number;
  isFirstDevice: boolean;
  expiresAt: number;
}

export interface SessionSummary {
  id: string;
  tokenHash: string;
  /** The public ID of the device. */
  deviceId: string;
  createdAt: number;
  lastUsedAt: number;
}

export interface DeviceKeys {
  deviceId: number;
  publicId: string;
  identityKey: Bytes;
  identityKeySignature: Bytes;
  signingKey: Bytes;
  /** Null until a new device has uploaded one. */
  signedPrekey: {
    keyId: number;
    createdAt: number | null;
    publicKey: Bytes;
    signature: Bytes;
  } | null;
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
/** Between two pushes to a device that was not connected since. */
const PUSH_PAUSE_MS = 60_000;
/** Below this, not even a few messages with their journal fit. */
const MIN_FREE_BYTES = 1024 * 1024;

/** What programs without special rights can still write to the disk that has this folder. */
export function freeBytes(folder: string): number {
  const { bavail, bsize } = statfsSync(folder);
  return bavail * bsize;
}

/** Every database query the server makes. */
export class Store {
  readonly #db: DatabaseSync;
  readonly #statements = new Map<string, StatementSync>();
  readonly #config: Pick<Config, 'messageLifetimeMs' | 'maxDatabaseBytes'>;

  constructor(db: DatabaseSync, config: Pick<Config, 'messageLifetimeMs' | 'maxDatabaseBytes'>) {
    this.#db = db;
    this.#config = config;
  }

  /** Keeps the compiled statement, which saves about a tenth of the time for each message. */
  #prepare(sql: string): StatementSync {
    const known = this.#statements.get(sql);
    if (known) return known;
    const statement = this.#db.prepare(sql);
    this.#statements.set(sql, statement);
    return statement;
  }

  /** Whether there is no room for new messages and accounts. Costs the same at any size. */
  get isFull(): boolean {
    return this.usedBytes() >= this.#config.maxDatabaseBytes;
  }

  /** Space in the file that is free again after deleting does not count. */
  usedBytes(): number {
    const row = this.#prepare(
      `SELECT (page_count - freelist_count) * page_size AS n
         FROM pragma_page_count(), pragma_freelist_count(), pragma_page_size()`,
    ).get() as { n: number };
    return row.n;
  }

  /** How much there is of everything, for the metrics. */
  countAll() {
    const row = this.#prepare(
      `SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM messages) AS waiting,
           (SELECT min(queued_at) FROM messages) AS oldest`,
    ).get() as { users: number; waiting: number; oldest: number | null };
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
    this.#prepare('DELETE FROM login_challenges WHERE expires_at <= ?').run(now);
    this.#prepare('DELETE FROM sessions WHERE expires_at <= ? OR last_used_at <= ?').run(
      now,
      now - sessionIdleMs,
    );
    // Apps confirm their address whenever they connect.
    this.#prepare('DELETE FROM push_subscriptions WHERE saved_at <= ?').run(
      now - this.#config.messageLifetimeMs,
    );
    const { changes } = this.#prepare(
      `DELETE FROM messages WHERE seq IN (
           SELECT seq FROM messages WHERE queued_at <= ? ORDER BY queued_at LIMIT ?)`,
    ).run(now - this.#config.messageLifetimeMs, CLEANUP_BATCH);
    return { messages: Number(changes), hasMore: changes === CLEANUP_BATCH };
  }

  /** Throws if nothing can be read or stored. */
  checkHealth(): void {
    this.#prepare('SELECT 1 FROM users LIMIT 1').get(); // Reads a table, so a lock is noticed.
    const path = this.#db.location();
    if (path !== null && freeBytes(dirname(path)) < MIN_FREE_BYTES) throw new Error('Disk full');
  }

  /** Saves a new user. Returns false if the username is taken. */
  createUser(registration: Registration): boolean {
    const { username, identityKey, identityKeySignature, signingKey, signedPrekey } = registration;
    return transaction(this.#db, () => {
      const isRetired = this.#prepare('SELECT 1 FROM retired_usernames WHERE username = ?').get(
        username,
      );
      if (isRetired) return false;
      const row = this.#prepare(
        `INSERT INTO users (username, identity_key, identity_key_signature, signing_key, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (username) DO NOTHING RETURNING id`,
      ).get(username, identityKey, identityKeySignature, signingKey, Date.now()) as
        { id: number } | undefined;
      if (!row) return false;
      const deviceId = this.#insertDevice(row.id, registration, true);
      this.replaceSignedPrekey(deviceId, signedPrekey);
      this.#insertPrekeys(deviceId, registration.oneTimePrekeys);
      return true;
    });
  }

  #insertDevice(
    userId: number,
    {
      identityKey,
      identityKeySignature,
      signingKey,
    }: Pick<DeviceKeys, 'identityKey' | 'identityKeySignature' | 'signingKey'>,
    isFirst: boolean,
  ): number {
    const { lastInsertRowid } = this.#prepare(
      `INSERT INTO devices (user_id, public_id, is_first, identity_key, identity_key_signature,
           signing_key)
         VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      userId,
      deviceIdOf(identityKey, signingKey),
      Number(isFirst),
      identityKey,
      identityKeySignature,
      signingKey,
    );
    return Number(lastInsertRowid);
  }

  findUser(username: string): User | undefined {
    return this.#prepare(
      `SELECT id, username, identity_key AS identityKey, signing_key AS signingKey
         FROM users WHERE username = ?`,
    ).get(username) as User | undefined;
  }

  /** One of a user's devices, or the first one if no ID is given. Never one that was removed. */
  findDevice(userId: number, publicId?: Bytes): Device | undefined {
    return this.#prepare(
      `SELECT id, signing_key AS signingKey FROM devices
         WHERE user_id = ?1 AND removed_at IS NULL
           AND CASE WHEN ?2 IS NULL THEN is_first = 1 ELSE public_id = ?2 END`,
    ).get(userId, publicId ?? null) as Device | undefined;
  }

  /** A user's devices, the first one first. */
  devicesOf(userId: number): DeviceSummary[] {
    const rows = this.#prepare(
      `SELECT id, lower(hex(public_id)) AS publicId, is_first AS isFirst,
           signed_prekey IS NOT NULL AS isReady
         FROM devices WHERE user_id = ? AND removed_at IS NULL ORDER BY is_first DESC, id`,
    ).all(userId) as unknown as {
      id: number;
      publicId: string;
      isFirst: number;
      isReady: number;
    }[];
    return rows.map((row) => ({
      ...row,
      isFirst: row.isFirst === 1,
      isReady: row.isReady === 1,
      oneTimePrekeysRemaining: this.countPrekeys(row.id),
    }));
  }

  /** The newest signed list of a user, or the one with a number. */
  deviceList(userId: number, number?: number): SignedDeviceList | undefined {
    return this.#prepare(
      `SELECT number, body, signature FROM device_lists
         WHERE user_id = ?1 AND (?2 IS NULL OR number = ?2) ORDER BY number DESC LIMIT 1`,
    ).get(userId, number ?? null) as SignedDeviceList | undefined;
  }

  /**
   * Saves a list whose signatures were checked. Adds the devices that are new in it, and takes
   * everything from those that are missing. Returns the IDs of both, or why it was refused.
   *
   * Numbers only go up. They may skip some, because after a restored backup the first device knows
   * newer lists than the server.
   */
  saveDeviceList(
    userId: number,
    list: DeviceList,
    { body, signature }: Pick<SignedDeviceList, 'body' | 'signature'>,
    maxDevices: number,
  ): { isNew: boolean; added: number; removed: number[] } | DeviceListProblem {
    return transaction(this.#db, () => {
      // The account may be gone since the signatures were checked, and its number given to another.
      if (this.findUser(list.user)?.id !== userId) return 'outdated_list';
      const last = this.deviceList(userId);
      if (last?.body === body) return { isNew: false, added: 0, removed: [] };
      if (list.number <= (last?.number ?? 0)) return 'outdated_list';
      if (
        last &&
        list.number === last.number + 1 &&
        (!list.prev || Buffer.compare(list.prev, deviceListHash(last.body)) !== 0)
      ) {
        return 'outdated_list';
      }
      const known = this.#prepare(
        `SELECT id, lower(hex(public_id)) AS publicId, removed_at IS NOT NULL AS isRemoved
           FROM devices WHERE user_id = ?`,
      ).all(userId) as unknown as { id: number; publicId: string; isRemoved: number }[];
      const listed = new Set(list.devices.map(({ id }) => Buffer.from(id).toString('hex')));
      if (known.some((device) => device.isRemoved && listed.has(device.publicId))) {
        return 'device_removed';
      }
      const knownIds = new Set(known.map(({ publicId }) => publicId));
      const added = list.devices.filter(({ id }) => !knownIds.has(Buffer.from(id).toString('hex')));
      // Only for new devices, so that removing one always works.
      if (added.length > 0 && list.devices.length > maxDevices) return 'too_many_devices';
      if (added.length > 0 && this.isFull) return 'server_full';

      this.#prepare(
        'INSERT INTO device_lists (user_id, number, body, signature) VALUES (?, ?, ?, ?)',
      ).run(userId, list.number, body, signature);
      this.#prepare(
        `DELETE FROM device_lists WHERE user_id = ?1 AND number NOT IN (
             SELECT number FROM device_lists WHERE user_id = ?1 ORDER BY number DESC LIMIT ?2)`,
      ).run(userId, LIMITS.rememberedDeviceLists);
      for (const device of added) this.#insertDevice(userId, device, false);
      const removed = known
        .filter((device) => !device.isRemoved && !listed.has(device.publicId))
        .map(({ id }) => id);
      for (const id of removed) this.#removeDevice(id);
      return { isNew: true, added: added.length, removed };
    });
  }

  /** Only the keys stay, so that the device can never be added again. */
  #removeDevice(id: number): void {
    for (const sql of [
      'DELETE FROM messages WHERE device_id = ?',
      'DELETE FROM sessions WHERE device_id = ?',
      'DELETE FROM login_challenges WHERE device_id = ?',
      'DELETE FROM one_time_prekeys WHERE device_id = ?',
      'DELETE FROM push_subscriptions WHERE device_id = ?',
    ]) {
      this.#prepare(sql).run(id);
    }
    this.#prepare(
      `UPDATE devices SET removed_at = ?, signed_prekey_id = NULL, signed_prekey = NULL,
           signed_prekey_signature = NULL, signed_prekey_created_at = NULL WHERE id = ?`,
    ).run(Date.now(), id);
  }

  /**
   * Deletes a user with everything the server has about them, including what they sent that is
   * still waiting. Only the name stays, so that nobody else can register it. Returns the IDs of their
   * files, whose contents the caller has to delete.
   */
  deleteUser({ id, username }: User): string[] {
    return transaction(this.#db, () => {
      const files = this.#prepare('SELECT id FROM files WHERE owner_id = ?').all(id);
      for (const sql of [
        'DELETE FROM messages WHERE sender_id = ?1 OR recipient_id = ?1',
        'DELETE FROM sessions WHERE user_id = ?1',
        `DELETE FROM login_challenges
           WHERE device_id IN (SELECT id FROM devices WHERE user_id = ?1)`,
        `DELETE FROM one_time_prekeys
           WHERE device_id IN (SELECT id FROM devices WHERE user_id = ?1)`,
        `DELETE FROM push_subscriptions
           WHERE device_id IN (SELECT id FROM devices WHERE user_id = ?1)`,
        'DELETE FROM device_lists WHERE user_id = ?1',
        'DELETE FROM recoveries WHERE user_id = ?1',
        'DELETE FROM devices WHERE user_id = ?1',
        'DELETE FROM files WHERE owner_id = ?1',
        'DELETE FROM users WHERE id = ?1',
      ]) {
        this.#prepare(sql).run(id);
      }
      this.#prepare(
        'INSERT INTO retired_usernames (username) VALUES (?) ON CONFLICT DO NOTHING',
      ).run(username);
      return files.map((file) => file['id'] as string);
    });
  }

  /**
   * Gives an account new keys and one new device, and takes everything from the old ones. "last" has
   * to be the newest list still, because the proof was made for that one. Returns false if not.
   */
  recoverUser(
    userId: number,
    registration: Registration,
    last: SignedDeviceList,
    signature: Bytes,
  ): boolean {
    return transaction(this.#db, () => {
      if (this.findUser(registration.username)?.id !== userId) return false;
      if (this.deviceList(userId)?.body !== last.body) return false;
      for (const { id } of this.devicesOf(userId)) this.#removeDevice(id);
      const { identityKey, identityKeySignature, signingKey } = registration;
      for (const [sql, ...values] of [
        ['UPDATE devices SET is_first = 0 WHERE user_id = ?', userId],
        ['DELETE FROM device_lists WHERE user_id = ?', userId],
        ['DELETE FROM recoveries WHERE user_id = ?', userId],
        [
          'INSERT INTO recoveries (user_id, list, list_signature, signature) VALUES (?, ?, ?, ?)',
          userId,
          last.body,
          last.signature,
          signature,
        ],
        [
          `UPDATE users SET identity_key = ?, identity_key_signature = ?, signing_key = ?
             WHERE id = ?`,
          identityKey,
          identityKeySignature,
          signingKey,
          userId,
        ],
      ] as const) {
        this.#prepare(sql).run(...values);
      }
      const deviceId = this.#insertDevice(userId, registration, true);
      this.replaceSignedPrekey(deviceId, registration.signedPrekey);
      this.#insertPrekeys(deviceId, registration.oneTimePrekeys);
      return true;
    });
  }

  /** How the account got its keys, if it was ever recovered. */
  recovery(userId: number): { list: string; listSignature: Bytes; signature: Bytes } | undefined {
    return this.#prepare(
      `SELECT list, list_signature AS listSignature, signature FROM recoveries WHERE user_id = ?`,
    ).get(userId) as { list: string; listSignature: Bytes; signature: Bytes } | undefined;
  }

  /** Null if a new device has not uploaded one yet. */
  signedPrekeyId(deviceId: number): number | null {
    const row = this.#prepare('SELECT signed_prekey_id AS id FROM devices WHERE id = ?').get(
      deviceId,
    ) as { id: number | null } | undefined;
    return row?.id ?? null;
  }

  /** Returns false unless the ID is higher than the last, so an old prekey never comes back. */
  replaceSignedPrekey(
    deviceId: number,
    { keyId, createdAt, publicKey, signature }: Registration['signedPrekey'] | SignedPrekey,
  ): boolean {
    const { changes } = this.#prepare(
      `UPDATE devices SET signed_prekey_id = ?1, signed_prekey = ?2, signed_prekey_signature = ?3,
           signed_prekey_created_at = ?4
         WHERE id = ?5 AND removed_at IS NULL
           AND (signed_prekey_id IS NULL OR signed_prekey_id < ?1)`,
    ).run(keyId, publicKey, signature, createdAt ?? null, deviceId);
    return changes === 1;
  }

  /** Adds one-time prekeys. Throws PrekeyRejectedError and saves none if any is not allowed. */
  addPrekeys(deviceId: number, prekeys: OneTimePrekey[]): void {
    transaction(this.#db, () => {
      // It may have been removed while its keys were being checked.
      const isThere = this.#prepare(
        'SELECT 1 FROM devices WHERE id = ? AND removed_at IS NULL',
      ).get(deviceId);
      if (!isThere) throw new PrekeyRejectedError('The device was removed');
      this.#insertPrekeys(deviceId, prekeys);
      if (this.countPrekeys(deviceId) > LIMITS.availablePrekeys) {
        throw new PrekeyRejectedError('Too many prekeys');
      }
    });
  }

  #insertPrekeys(deviceId: number, prekeys: OneTimePrekey[]): void {
    const { last } = this.#prepare(
      'SELECT coalesce(max(key_id), 0) AS last FROM one_time_prekeys WHERE device_id = ?',
    ).get(deviceId) as { last: number };
    if (prekeys.some(({ keyId }) => keyId <= last)) {
      throw new PrekeyRejectedError('Prekey IDs have to go up');
    }
    const insert = this.#prepare(
      `INSERT INTO one_time_prekeys (device_id, key_id, public_key) VALUES (?, ?, ?)
       ON CONFLICT DO NOTHING`,
    );
    for (const { keyId, publicKey } of prekeys) {
      if (insert.run(deviceId, keyId, publicKey).changes === 0) {
        throw new PrekeyRejectedError('Prekey was already uploaded');
      }
    }
    // The last one always stays, so an ID never comes back, however long ago it was used.
    this.#prepare(
      `DELETE FROM one_time_prekeys WHERE device_id = ?1 AND issued = 1 AND key_id <= (
           SELECT max(key_id) FROM one_time_prekeys WHERE device_id = ?1) - ?2`,
    ).run(deviceId, LIMITS.rememberedPrekeys);
  }

  countPrekeys(deviceId: number): number {
    const row = this.#prepare(
      'SELECT count(*) AS n FROM one_time_prekeys WHERE device_id = ? AND issued = 0',
    ).get(deviceId) as { n: number };
    return row.n;
  }

  /** The public keys of a user's devices, the first one first. */
  deviceKeys(userId: number): DeviceKeys[] {
    const rows = this.#prepare(
      `SELECT id AS deviceId, lower(hex(public_id)) AS publicId, identity_key AS identityKey,
           identity_key_signature AS identityKeySignature, signing_key AS signingKey,
           signed_prekey_id AS keyId, signed_prekey AS publicKey,
           signed_prekey_signature AS signature, signed_prekey_created_at AS createdAt
         FROM devices WHERE user_id = ? AND removed_at IS NULL ORDER BY is_first DESC, id`,
    ).all(userId) as unknown as (Omit<DeviceKeys, 'signedPrekey'> &
      ({ keyId: null } | NonNullable<DeviceKeys['signedPrekey']>))[];
    return rows.map((row) => {
      const { deviceId, publicId, identityKey, identityKeySignature, signingKey } = row;
      const identity = { deviceId, publicId, identityKey, identityKeySignature, signingKey };
      if (row.keyId === null) return { ...identity, signedPrekey: null };
      const { keyId, createdAt, publicKey, signature } = row;
      return { ...identity, signedPrekey: { keyId, createdAt, publicKey, signature } };
    });
  }

  /** Uses up one of a device's one-time prekeys. Returns null when it has none left. */
  takePrekey(deviceId: number): OneTimePrekey | null {
    const prekey = this.#prepare(
      `UPDATE one_time_prekeys SET issued = 1
         WHERE device_id = ?1 AND key_id = (
           SELECT min(key_id) FROM one_time_prekeys WHERE device_id = ?1 AND issued = 0)
         RETURNING key_id AS keyId, public_key AS publicKey`,
    ).get(deviceId) as OneTimePrekey | undefined;
    return prekey ?? null;
  }

  createChallenge(deviceId: number, lifetimeMs: number): { challenge: Bytes; expiresAt: number } {
    const now = Date.now();
    const challenge = new Uint8Array(randomBytes(CHALLENGE_BYTES));
    const expiresAt = now + lifetimeMs;
    this.#prepare('DELETE FROM login_challenges WHERE expires_at <= ?').run(now);
    this.#prepare(
      'INSERT INTO login_challenges (challenge, device_id, expires_at) VALUES (?, ?, ?)',
    ).run(challenge, deviceId, expiresAt);
    return { challenge, expiresAt };
  }

  /** Deletes a challenge and returns whether it was valid. A second attempt always fails. */
  useChallenge(deviceId: number, challenge: Bytes): boolean {
    const row = this.#prepare(
      'DELETE FROM login_challenges WHERE challenge = ? AND device_id = ? RETURNING expires_at',
    ).get(challenge, deviceId) as { expires_at: number } | undefined;
    return row !== undefined && row.expires_at > Date.now();
  }

  /**
   * Creates a session and returns its token. The token itself is not stored. Returns undefined if
   * the device was removed while its signature was being checked.
   */
  createSession(
    deviceId: number,
    lifetimeMs: number,
    idleMs: number,
  ): { id: string; token: string } | undefined {
    const now = Date.now();
    const id = randomUUID();
    const token = randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
    this.#prepare('DELETE FROM sessions WHERE expires_at <= ? OR last_used_at <= ?').run(
      now,
      now - idleMs,
    );
    const { changes } = this.#prepare(
      `INSERT INTO sessions (token_hash, id, user_id, device_id, created_at, last_used_at,
           expires_at)
         SELECT ?1, ?2, user_id, id, ?4, ?4, ?5 FROM devices WHERE id = ?3 AND removed_at IS NULL`,
    ).run(hashToken(token), id, deviceId, now, now + lifetimeMs);
    return changes === 1 ? { id, token } : undefined;
  }

  /** Finds the session for a token, and records that it was used. */
  findSession(token: string, idleMs: number): Session | undefined {
    const tokenHash = hashToken(token);
    const now = Date.now();
    const row = this.#prepare(
      `SELECT sessions.id AS id, sessions.user_id AS userId, username, device_id AS deviceId,
           is_first AS isFirst, expires_at AS expiresAt
         FROM sessions JOIN users ON users.id = sessions.user_id
           JOIN devices ON devices.id = device_id
         WHERE token_hash = ? AND expires_at > ? AND last_used_at > ? AND removed_at IS NULL`,
    ).get(tokenHash, now, now - idleMs) as
      (Omit<Session, 'tokenHash' | 'isFirstDevice'> & { isFirst: number }) | undefined;
    if (!row) return undefined;
    const { isFirst, ...rest } = row;
    const session = {
      ...rest,
      isFirstDevice: isFirst === 1,
      tokenHash: tokenHash.toString('hex'),
    };
    this.touchSession(session);
    return session;
  }

  touchSession({ tokenHash }: Session): void {
    const now = Date.now();
    this.#prepare(
      'UPDATE sessions SET last_used_at = ? WHERE token_hash = ? AND last_used_at <= ?',
    ).run(now, Buffer.from(tokenHash, 'hex'), now - LAST_USE_MS);
  }

  /** A user's logins that still work, newest first. */
  sessionsOf(userId: number, idleMs: number): SessionSummary[] {
    const now = Date.now();
    const rows = this.#prepare(
      `SELECT sessions.id AS id, token_hash AS tokenHash, lower(hex(public_id)) AS deviceId,
           created_at AS createdAt, last_used_at AS lastUsedAt
         FROM sessions JOIN devices ON devices.id = device_id
         WHERE sessions.user_id = ? AND expires_at > ? AND last_used_at > ?
         ORDER BY created_at DESC`,
    ).all(userId, now, now - idleMs) as unknown as (Omit<SessionSummary, 'tokenHash'> & {
      tokenHash: Bytes;
    })[];
    return rows.map((row) => ({ ...row, tokenHash: Buffer.from(row.tokenHash).toString('hex') }));
  }

  deleteSession({ tokenHash }: Pick<Session, 'tokenHash'>): void {
    this.#prepare('DELETE FROM sessions WHERE token_hash = ?').run(Buffer.from(tokenHash, 'hex'));
  }

  /** For somebody who ended a login on purpose. That also ends the pushes of its device. */
  endSession({ tokenHash }: Pick<Session, 'tokenHash'>): void {
    this.#prepare(
      `DELETE FROM push_subscriptions
         WHERE device_id = (SELECT device_id FROM sessions WHERE token_hash = ?)`,
    ).run(Buffer.from(tokenHash, 'hex'));
    this.deleteSession({ tokenHash });
  }

  /** The key that signs pushes. Made once. */
  pushKey(create: () => Bytes): Bytes {
    const read = () =>
      this.#prepare('SELECT private_key FROM push_key').get() as { private_key: Bytes } | undefined;
    if (!read()) this.#prepare('INSERT INTO push_key VALUES (1, ?)').run(create());
    return (read() as { private_key: Bytes }).private_key;
  }

  /** Replaces what the device had before. A browser belongs to one device only. */
  savePushAddress(deviceId: number, address: string, kinds: readonly PushKind[]): void {
    transaction(this.#db, () => {
      this.#prepare('DELETE FROM push_subscriptions WHERE address = ? AND device_id <> ?').run(
        address,
        deviceId,
      );
      this.#prepare(
        `INSERT INTO push_subscriptions (device_id, address, kinds, saved_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (device_id) DO UPDATE
           SET address = excluded.address, kinds = excluded.kinds, saved_at = excluded.saved_at`,
      ).run(deviceId, address, kinds.join(' '), Date.now());
    });
  }

  deletePush(deviceId: number): void {
    this.#prepare('DELETE FROM push_subscriptions WHERE device_id = ?').run(deviceId);
  }

  deletePushAddress(address: string): void {
    this.#prepare('DELETE FROM push_subscriptions WHERE address = ?').run(address);
  }

  deletePushAddresses(): void {
    this.#prepare('DELETE FROM push_subscriptions').run();
  }

  /**
   * Where to send a push of this kind, and counts it. Undefined if the user does not want it, or was
   * told already. Only what cannot wait may come again before the device was connected.
   */
  takePush(deviceId: number, kind: PushKind): string | undefined {
    const now = Date.now();
    const canRepeat = kind === 'call' || kind === 'security' ? 1 : 0;
    // No kind is a part of another one's name, so instr() is exact.
    const row = this.#prepare(
      `UPDATE push_subscriptions SET sent = sent + 1, sent_at = ?1
         WHERE device_id = ?2 AND instr(kinds, ?3) > 0
           AND (sent = 0 OR (?4 = 1 AND sent < ?5 AND sent_at <= ?6))
         RETURNING address`,
    ).get(now, deviceId, kind, canRepeat, LIMITS.pushesPerAbsence, now - PUSH_PAUSE_MS) as
      { address: string } | undefined;
    return row?.address;
  }

  /** The push did not go out, so the next one may. */
  returnPush(address: string): void {
    this.#prepare('UPDATE push_subscriptions SET sent = max(sent - 1, 0) WHERE address = ?').run(
      address,
    );
  }

  /** The user is here, so the next absence starts new. */
  resetPushes(deviceId: number): void {
    this.#prepare('UPDATE push_subscriptions SET sent = 0 WHERE device_id = ? AND sent > 0').run(
      deviceId,
    );
  }

  /**
   * Blocks a user, and deletes what they sent that is still waiting. Returns false if there are too
   * many blocked users.
   */
  block(userId: number, blockedId: number): boolean {
    return transaction(this.#db, () => {
      this.#prepare(
        `INSERT INTO blocks (user_id, blocked_id)
           SELECT ?1, ?2 WHERE (SELECT count(*) FROM blocks WHERE user_id = ?1) < ?3
           ON CONFLICT DO NOTHING`,
      ).run(userId, blockedId, LIMITS.blockedUsers);
      const isBlocked = this.#prepare(
        'SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = ?',
      ).get(userId, blockedId);
      if (!isBlocked) return false;
      this.#prepare('DELETE FROM messages WHERE recipient_id = ? AND sender_id = ?').run(
        userId,
        blockedId,
      );
      return true;
    });
  }

  unblock(userId: number, blockedId: number): void {
    this.#prepare('DELETE FROM blocks WHERE user_id = ? AND blocked_id = ?').run(userId, blockedId);
  }

  /** Whether either of two users has blocked the other. */
  isBlockedBetween(userId: number, otherId: number): boolean {
    const row = this.#prepare(
      `SELECT 1 FROM blocks
         WHERE (user_id = ?1 AND blocked_id = ?2) OR (user_id = ?2 AND blocked_id = ?1)`,
    ).get(userId, otherId);
    return row !== undefined;
  }

  /** Queues a message for one device, or returns undefined if the sender or everyone has too much waiting. */
  queueMessage(
    senderId: number,
    deviceId: number,
    payload: Bytes,
  ): { id: string; expiresAt: number } | undefined {
    if (this.isFull) return undefined;
    const waiting = this.#prepare(
      `SELECT count(*) AS toAll, total(device_id = ?2) AS toOne,
           total(length(payload)) AS bytes
         FROM messages WHERE sender_id = ?1`,
    ).get(senderId, deviceId) as { toAll: number; toOne: number; bytes: number };
    if (
      waiting.toOne >= LIMITS.queuedPerPair ||
      waiting.toAll >= LIMITS.queuedPerSender ||
      waiting.bytes + payload.length > LIMITS.queuedBytesPerSender
    ) {
      return undefined;
    }
    const id = randomUUID();
    const now = Date.now();
    this.#prepare(
      `INSERT INTO messages (id, sender_id, recipient_id, device_id, payload, queued_at)
         SELECT ?, ?, user_id, id, ?, ? FROM devices WHERE id = ?`,
    ).run(id, senderId, payload, now, deviceId);
    return { id, expiresAt: now + this.#config.messageLifetimeMs };
  }

  /** Reads a device's waiting messages, oldest first, starting after a position. */
  waitingMessages(deviceId: number, afterSeq: number, limit: number): QueuedMessage[] {
    return this.#prepare(
      `SELECT seq, messages.id AS id, username AS "from", payload, queued_at AS queuedAt
         FROM messages JOIN users ON users.id = sender_id
         WHERE device_id = ? AND seq > ? AND queued_at > ? ORDER BY seq LIMIT ?`,
    ).all(
      deviceId,
      afterSeq,
      Date.now() - this.#config.messageLifetimeMs,
      limit,
    ) as unknown as QueuedMessage[];
  }

  /** Deletes a delivered message and returns whether it existed. Only the device it is for can do this. */
  deleteMessage(deviceId: number, id: string): boolean {
    const { changes } = this.#prepare('DELETE FROM messages WHERE id = ? AND device_id = ?').run(
      id,
      deviceId,
    );
    return changes === 1;
  }

  addFile(id: string, ownerId: number, size: number): void {
    this.#prepare('INSERT INTO files (id, owner_id, size, uploaded_at) VALUES (?, ?, ?, ?)').run(
      id,
      ownerId,
      size,
      Date.now(),
    );
  }

  findFile(id: string): { ownerId: number; size: number; uploadedAt: number } | undefined {
    return this.#prepare(
      'SELECT owner_id AS ownerId, size, uploaded_at AS uploadedAt FROM files WHERE id = ?',
    ).get(id) as { ownerId: number; size: number; uploadedAt: number } | undefined;
  }

  /** Uploaded again, so it is kept as long as if it were new. */
  renewFile(id: string): void {
    this.#prepare('UPDATE files SET uploaded_at = ? WHERE id = ?').run(Date.now(), id);
  }

  /** How much one user stores, or everyone together. */
  fileUsage(ownerId?: number): { count: number; bytes: number } {
    const sql = 'SELECT count(*) AS count, total(size) AS bytes FROM files';
    const row =
      ownerId === undefined
        ? this.#prepare(sql).get()
        : this.#prepare(`${sql} WHERE owner_id = ?`).get(ownerId);
    return row as { count: number; bytes: number };
  }

  /** Forgets a file, and returns whether it was there. Only its owner can do this. */
  deleteFile(id: string, ownerId: number): boolean {
    const { changes } = this.#prepare('DELETE FROM files WHERE id = ? AND owner_id = ?').run(
      id,
      ownerId,
    );
    return changes === 1;
  }

  /** Forgets some of the files from before a time. The caller has to delete the contents. */
  deleteExpiredFiles(before: number): { ids: string[]; hasMore: boolean } {
    const rows = this.#prepare(
      `DELETE FROM files WHERE id IN (
           SELECT id FROM files WHERE uploaded_at <= ? ORDER BY uploaded_at LIMIT ?) RETURNING id`,
    ).all(before, CLEANUP_BATCH);
    return { ids: rows.map(({ id }) => id as string), hasMore: rows.length === CLEANUP_BATCH };
  }
}

function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
