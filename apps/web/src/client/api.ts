import type { PrekeyBundle, SignedIdentity } from '@e2ee-chat/crypto';
import { fromBase64, toBase64 } from './encoding.ts';
import { ApiError } from './errors.ts';
import type { OneTimePrekey } from './key-store.ts';

type PublicPrekey = Pick<OneTimePrekey, 'keyId' | 'publicKey'>;

interface BundleResponse {
  identityKey: string;
  identityKeySignature: string;
  signingKey: string;
  signedPrekey: { keyId: number; publicKey: string; signature: string };
  oneTimePrekey: { keyId: number; publicKey: string } | null;
}

/** The server's HTTP API. Only public keys and signatures are ever passed to it. */
export class Api {
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;

  constructor(baseUrl: string, fetchFunction: typeof fetch) {
    this.#baseUrl = baseUrl;
    this.#fetch = fetchFunction;
  }

  async register(
    username: string,
    identity: SignedIdentity,
    signedPrekey: PrekeyBundle['signedPrekey'],
    oneTimePrekeys: PublicPrekey[],
  ): Promise<void> {
    await this.#post('/api/register', {
      username,
      identityKey: toBase64(identity.identityKey),
      identityKeySignature: toBase64(identity.identityKeySignature),
      signingKey: toBase64(identity.signingKey),
      signedPrekey: {
        keyId: signedPrekey.keyId,
        publicKey: toBase64(signedPrekey.publicKey),
        signature: toBase64(signedPrekey.signature),
      },
      oneTimePrekeys: encodePrekeys(oneTimePrekeys),
    });
  }

  async requestChallenge(username: string) {
    const response = (await this.#post('/api/login/challenge', { username })) as {
      challenge: string;
    };
    return fromBase64(response.challenge);
  }

  /** Logs in, which sets the session cookie. Returns how many one-time prekeys are left. */
  async logIn(
    username: string,
    challenge: Uint8Array<ArrayBuffer>,
    signature: Uint8Array<ArrayBuffer>,
  ): Promise<number> {
    const response = (await this.#post('/api/login', {
      username,
      challenge: toBase64(challenge),
      signature: toBase64(signature),
    })) as { oneTimePrekeysRemaining: number };
    return response.oneTimePrekeysRemaining;
  }

  /** Adds one-time prekeys. Returns how many are now available. */
  async uploadPrekeys(prekeys: PublicPrekey[]): Promise<number> {
    const response = (await this.#post('/api/prekeys', {
      oneTimePrekeys: encodePrekeys(prekeys),
    })) as { oneTimePrekeysRemaining: number };
    return response.oneTimePrekeysRemaining;
  }

  /** Whether a user with exactly this name exists. */
  async userExists(username: string): Promise<boolean> {
    try {
      await this.#request('GET', `/api/users/${encodeURIComponent(username)}`);
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return false;
      throw error;
    }
  }

  /** Fetches a user's public keys. This uses up one of their one-time prekeys. */
  async fetchBundle(username: string): Promise<PrekeyBundle> {
    const path = `/api/users/${encodeURIComponent(username)}/bundle`;
    const bundle = (await this.#post(path)) as BundleResponse;
    const { signedPrekey, oneTimePrekey } = bundle;
    return {
      identity: {
        identityKey: fromBase64(bundle.identityKey),
        signingKey: fromBase64(bundle.signingKey),
        identityKeySignature: fromBase64(bundle.identityKeySignature),
      },
      signedPrekey: {
        keyId: signedPrekey.keyId,
        publicKey: fromBase64(signedPrekey.publicKey),
        signature: fromBase64(signedPrekey.signature),
      },
      oneTimePrekey: oneTimePrekey && {
        keyId: oneTimePrekey.keyId,
        publicKey: fromBase64(oneTimePrekey.publicKey),
      },
    };
  }

  async #post(path: string, body?: unknown): Promise<unknown> {
    return this.#request('POST', path, body);
  }

  async #request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    const response = await this.#fetch(`${this.#baseUrl}${path}`, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      // A proxy in front of the server may answer with something other than JSON.
      const { error } = (await response.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(response.status, error ?? 'unknown_error');
    }
    return response.json();
  }
}

function encodePrekeys(prekeys: PublicPrekey[]) {
  return prekeys.map(({ keyId, publicKey }) => ({ keyId, publicKey: toBase64(publicKey) }));
}
