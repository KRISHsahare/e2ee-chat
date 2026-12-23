import {
  type Bytes,
  InvalidMessageError,
  type PrekeyBundle,
  type SignedIdentity,
  type SignedPrekey,
} from '@e2ee-chat/crypto';
import { fromBase64, toBase64 } from './encoding.ts';
import { ApiError } from './errors.ts';
import type { OneTimePrekey } from './key-store.ts';

type PublicPrekey = Pick<OneTimePrekey, 'keyId' | 'publicKey'>;

interface EncodedPrekey {
  keyId: number;
  createdAt: number | null;
  publicKey: string;
  signature: string;
}

/** One login of this account, as the server tells it. */
export interface Login {
  id: string;
  createdAt: number;
  lastUsedAt: number;
  isCurrent: boolean;
  isConnected: boolean;
}

export interface LoginResult {
  sessionId: string;
  /** Which of our signed prekeys the server gives to others. */
  signedPrekeyId: number;
  oneTimePrekeysRemaining: number;
}

interface BundleResponse {
  identityKey: string;
  identityKeySignature: string;
  signingKey: string;
  signedPrekey: EncodedPrekey;
  oneTimePrekey: { keyId: number; publicKey: string } | null;
}

/** The server's HTTP API. Only public keys, signatures and encrypted files are ever passed to it. */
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
    signedPrekey: SignedPrekey,
    oneTimePrekeys: PublicPrekey[],
  ): Promise<void> {
    await this.#post('/api/register', {
      username,
      identityKey: toBase64(identity.identityKey),
      identityKeySignature: toBase64(identity.identityKeySignature),
      signingKey: toBase64(identity.signingKey),
      signedPrekey: encodePrekey(signedPrekey),
      oneTimePrekeys: encodePrekeys(oneTimePrekeys),
    });
  }

  async requestChallenge(username: string) {
    const response = (await this.#post('/api/login/challenge', { username })) as {
      challenge: string;
    };
    return fromBase64(response.challenge);
  }

  /** Logs in, which sets the session cookie. */
  async logIn(
    username: string,
    challenge: Uint8Array<ArrayBuffer>,
    signature: Uint8Array<ArrayBuffer>,
  ): Promise<LoginResult> {
    return (await this.#post('/api/login', {
      username,
      challenge: toBase64(challenge),
      signature: toBase64(signature),
    })) as LoginResult;
  }

  async logOut(): Promise<void> {
    await this.#post('/api/logout');
  }

  async logins(): Promise<Login[]> {
    return ((await this.#request('GET', '/api/sessions')) as { sessions: Login[] }).sessions;
  }

  /** Ends one login, or all except this one. */
  async endLogin(id?: string): Promise<void> {
    const path = id === undefined ? '' : `/${encodeURIComponent(id)}`;
    await this.#request('DELETE', `/api/sessions${path}`);
  }

  async deleteAccount(
    challenge: Uint8Array<ArrayBuffer>,
    signature: Uint8Array<ArrayBuffer>,
  ): Promise<void> {
    await this.#request('DELETE', '/api/account', {
      challenge: toBase64(challenge),
      signature: toBase64(signature),
    });
  }

  async replaceSignedPrekey(prekey: SignedPrekey): Promise<void> {
    await this.#request('PUT', '/api/signed-prekey', encodePrekey(prekey));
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

  /** Whether the server gives others exactly our identity, with one of our signed prekeys. */
  async offersOurKeys(
    username: string,
    identity: SignedIdentity,
    prekeys: SignedPrekey[],
  ): Promise<boolean> {
    const path = `/api/users/${encodeURIComponent(username)}/identity`;
    // Compared as text, so that nonsense counts as different instead of failing.
    const offered = (await this.#request('GET', path)) as Partial<BundleResponse>;
    const prekey = offered.signedPrekey;
    return (
      offered.identityKey === toBase64(identity.identityKey) &&
      offered.identityKeySignature === toBase64(identity.identityKeySignature) &&
      offered.signingKey === toBase64(identity.signingKey) &&
      prekeys.some(
        ({ keyId, createdAt, publicKey, signature }) =>
          prekey?.keyId === keyId &&
          prekey.createdAt === createdAt &&
          prekey.publicKey === toBase64(publicKey) &&
          prekey.signature === toBase64(signature),
      )
    );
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
        createdAt: signedPrekey.createdAt,
        publicKey: fromBase64(signedPrekey.publicKey),
        signature: fromBase64(signedPrekey.signature),
      },
      oneTimePrekey: oneTimePrekey && {
        keyId: oneTimePrekey.keyId,
        publicKey: fromBase64(oneTimePrekey.publicKey),
      },
    };
  }

  /** The server then refuses messages between the two, in both directions. */
  async setBlocked(username: string, isBlocked: boolean): Promise<void> {
    const path = `/api/blocks/${encodeURIComponent(username)}`;
    await this.#request(isBlocked ? 'PUT' : 'DELETE', path);
  }

  /** Repeating it with the same ID is safe. */
  async uploadFile(id: string, data: Bytes, signal: AbortSignal): Promise<void> {
    const headers = { 'Content-Type': 'application/octet-stream' };
    await this.#send(`/api/files/${id}`, { method: 'PUT', headers, body: data, signal });
  }

  /** Fetches an encrypted file. Returns what arrived, but never more than expected. */
  async downloadFile(id: string, token: string, size: number, signal: AbortSignal): Promise<Bytes> {
    const headers = { 'X-File-Token': token };
    const response = await this.#send(`/api/files/${id}`, { headers, signal });
    const data = new Uint8Array(size);
    let length = 0;
    const reader = response.body?.getReader();
    for (;;) {
      const part = await reader?.read();
      if (!part || part.done) return data.subarray(0, length);
      if (length + part.value.length > size) {
        await reader?.cancel();
        throw new InvalidMessageError('The server sent more than the file has');
      }
      data.set(part.value, length);
      length += part.value.length;
    }
  }

  async deleteFile(id: string): Promise<void> {
    await this.#request('DELETE', `/api/files/${id}`);
  }

  async #post(path: string, body?: unknown): Promise<unknown> {
    return this.#request('POST', path, body);
  }

  async #request(method: string, path: string, body?: unknown): Promise<unknown> {
    const response = await this.#send(path, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    return response.status === 204 ? undefined : response.json();
  }

  async #send(path: string, init: RequestInit): Promise<Response> {
    const response = await this.#fetch(`${this.#baseUrl}${path}`, init);
    if (!response.ok) {
      // A proxy in front of the server may answer with something other than JSON.
      const { error } = (await response.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(response.status, error ?? 'unknown_error');
    }
    return response;
  }
}

const encodePrekey = ({ keyId, createdAt, publicKey, signature }: SignedPrekey) => ({
  keyId,
  // Only an account made by an older app has none.
  ...(createdAt === null ? {} : { createdAt }),
  publicKey: toBase64(publicKey),
  signature: toBase64(signature),
});

function encodePrekeys(prekeys: PublicPrekey[]) {
  return prekeys.map(({ keyId, publicKey }) => ({ keyId, publicKey: toBase64(publicKey) }));
}
