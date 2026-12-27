import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import type { Config } from './config.ts';
import { type Log, errorFields } from './log.ts';
import type { Store } from './store.ts';

/** What a user can choose. The first four are said by the app of the sender. */
export const LABELS = ['message', 'group', 'contact', 'call'] as const;
export const PUSH_KINDS = [...LABELS, 'security'] as const;
export type PushKind = (typeof PUSH_KINDS)[number];

/** The push services of Chrome, Firefox, Safari and Edge. */
const SERVICES = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^[\w-]+\.notify\.windows\.com$/,
];
/** For devices that are off. All services take this much. */
const LIFETIME_SECONDS = 28 * 24 * 60 * 60;
const TOKEN_SECONDS = 12 * 60 * 60;
const TIMEOUT_MS = 10_000;
// shortcut: above this, pushes are dropped and not queued, until one server has thousands of users.
const MAX_AT_ONCE = 200;

/** Without this check, a user could make the server contact any address that it can reach. */
export function isPushAddress(text: string): boolean {
  if (!URL.canParse(text)) return false;
  const { protocol, hostname, port, username, password } = new URL(text);
  return (
    protocol === 'https:' &&
    port === '' &&
    username === '' &&
    password === '' &&
    SERVICES.some((service) => service.test(hostname))
  );
}

/**
 * Wakes devices that are not connected. A push is always empty, so the push service only learns that
 * and when there was one. See docs/PUSH_NOTIFICATION_SECURITY.md.
 */
export class Pushes {
  /** What browsers need to accept pushes from this server only. Null if pushes are off. */
  readonly publicKey: string | null = null;
  readonly #store: Store;
  readonly #log: Log;
  readonly #send: typeof fetch;
  /** Undefined if pushes are off. */
  readonly #authorize: ((origin: string) => string) | undefined;
  #running = 0;

  constructor(store: Store, config: Config, log: Log, send: typeof fetch) {
    this.#store = store;
    this.#log = log;
    this.#send = send;
    if (!config.push) {
      store.deletePushAddresses();
      return;
    }
    const { contact } = config.push;
    const key = createPrivateKey({
      key: Buffer.from(store.pushKey(newKey)),
      format: 'der',
      type: 'pkcs8',
    });
    const { x = '', y = '' } = createPublicKey(key).export({ format: 'jwk' });
    const point = [Buffer.of(4), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')];
    const publicKey = Buffer.concat(point).toString('base64url');
    this.publicKey = publicKey;
    // A signed token of RFC 8292. It names the push service, so that no other one can use it.
    this.#authorize = (origin) => {
      const exp = Math.floor(Date.now() / 1000) + TOKEN_SECONDS;
      const content = [
        { typ: 'JWT', alg: 'ES256' },
        { aud: origin, exp, sub: contact },
      ].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'));
      const text = content.join('.');
      const signature = sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' });
      return `vapid t=${text}.${signature.toString('base64url')}, k=${publicKey}`;
    };
  }

  /** Sends a push, if the user of the device wants this kind and is not told already. */
  notify(deviceId: number, kind: PushKind): void {
    if (!this.#authorize || this.#running >= MAX_AT_ONCE) return;
    const address = this.#store.takePush(deviceId, kind);
    if (address === undefined) return;
    this.#running += 1;
    void this.#deliver(address, this.#authorize(new URL(address).origin)).finally(() => {
      this.#running -= 1;
    });
  }

  async #deliver(address: string, authorization: string): Promise<void> {
    try {
      const { status, ok, body } = await this.#send(address, {
        method: 'POST',
        headers: {
          Authorization: authorization,
          TTL: String(LIFETIME_SECONDS),
          Urgency: 'high',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await body?.cancel();
      if (ok) {
        this.#log('push_sent');
      } else if (status === 404 || status === 410) {
        this.#store.deletePushAddress(address);
        this.#log('push_expired');
      } else {
        this.#store.returnPush(address);
        this.#log('push_failed', { status });
      }
    } catch (error) {
      this.#log('push_failed', errorFields(error));
      try {
        this.#store.returnPush(address);
      } catch {
        // A locked or closed database. Then the user hears nothing until the next visit.
      }
    }
  }
}

function newKey(): Uint8Array<ArrayBuffer> {
  const { privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    privateKeyEncoding: { format: 'der', type: 'pkcs8' },
    publicKeyEncoding: { format: 'der', type: 'spki' },
  });
  return new Uint8Array(privateKey);
}
