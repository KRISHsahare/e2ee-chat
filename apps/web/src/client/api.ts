import {
  type Bytes,
  InvalidMessageError,
  type PrekeyBundle,
  type LinkMessage,
  type SignedDeviceList,
  type SignedIdentity,
  type SignedPrekey,
} from '@e2ee-chat/crypto';
import type { RelayLogin } from './call-content.ts';
import { fromBase64, toBase64 } from './encoding.ts';
import { ApiError } from './errors.ts';
import type { PushKind } from './push-kinds.ts';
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
  deviceId: string;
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
  /** For browsers that want pushes. Null if the server has none, and older ones leave it out. */
  pushKey?: string | null;
  /** Whether new groups may have up to 50 members. Older servers leave it out. */
  largeGroups?: boolean;
}

interface BundleResponse {
  identityKey: string;
  identityKeySignature: string;
  signingKey: string;
  signedPrekey: EncodedPrekey;
  oneTimePrekey: { keyId: number; publicKey: string } | null;
}

interface DeviceBundleResponse extends Omit<BundleResponse, 'signedPrekey'> {
  id: string;
  /** Null until the device has logged in for the first time. */
  signedPrekey: EncodedPrekey | null;
}

/** The server's HTTP API. Only public keys, signatures and encrypted files are ever passed to it. */
export class Api {
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  /** How far the clock of the server is ahead of ours, in milliseconds. Exact to about a second. */
  clockOffset = 0;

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
    await this.#post(
      '/api/register',
      encodeRegistration(username, identity, signedPrekey, oneTimePrekeys),
    );
  }

  /** The same for an account that exists, with a proof from its recovery key. Needs no login. */
  async recover(
    username: string,
    identity: SignedIdentity,
    signedPrekey: SignedPrekey,
    oneTimePrekeys: PublicPrekey[],
    proof: Bytes,
  ): Promise<void> {
    await this.#post('/api/recovery', {
      registration: encodeRegistration(username, identity, signedPrekey, oneTimePrekeys),
      signature: toBase64(proof),
    });
  }

  /** The newest list of devices, for somebody who cannot log in any more. */
  async recoveryList(username: string): Promise<SignedDeviceList> {
    const path = `/api/recovery/${encodeURIComponent(username)}`;
    const response = (await this.#request('GET', path)) as { list: string; signature: string };
    return { body: response.list, signature: fromBase64(response.signature) };
  }

  /** How a user moved to new keys: the last list before, and what its recovery key signed. */
  async recoveryOf(username: string): Promise<{ list: SignedDeviceList; proof: Bytes }> {
    const path = `/api/users/${encodeURIComponent(username)}/recovery`;
    const { list, listSignature, signature } = (await this.#request('GET', path)) as {
      list: string;
      listSignature: string;
      signature: string;
    };
    return {
      list: { body: list, signature: fromBase64(listSignature) },
      proof: fromBase64(signature),
    };
  }

  /** For a linked device, with its ID. Without one it is for the first device. */
  async requestChallenge(username: string, deviceId?: string) {
    const response = (await this.#post('/api/login/challenge', { username, deviceId })) as {
      challenge: string;
    };
    return fromBase64(response.challenge);
  }

  /** Logs in, which sets the session cookie. */
  async logIn(
    username: string,
    challenge: Uint8Array<ArrayBuffer>,
    signature: Uint8Array<ArrayBuffer>,
    deviceId?: string,
  ): Promise<LoginResult> {
    return (await this.#post('/api/login', {
      username,
      deviceId,
      challenge: toBase64(challenge),
      signature: toBase64(signature),
    })) as LoginResult;
  }

  async logOut(): Promise<void> {
    await this.#post('/api/logout');
  }

  /** Where this browser can be woken, and for what. */
  async savePush(endpoint: string, kinds: readonly PushKind[]): Promise<void> {
    await this.#request('PUT', '/api/push', { endpoint, kinds });
  }

  async deletePush(): Promise<void> {
    await this.#request('DELETE', '/api/push');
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
    return decodeBundle((await this.#post(path)) as BundleResponse);
  }

  /** The same for all devices that are ready, by their ID, but never for this one. */
  async fetchBundles(username: string): Promise<Map<string, PrekeyBundle>> {
    const path = `/api/users/${encodeURIComponent(username)}/bundles`;
    const { devices } = (await this.#post(path)) as { devices: DeviceBundleResponse[] };
    return new Map(
      devices.flatMap(({ id, signedPrekey, ...keys }) =>
        signedPrekey ? [[id, decodeBundle({ ...keys, signedPrekey })]] : [],
      ),
    );
  }

  async devices(): Promise<{
    limit: number;
    devices: { id: string; isReady: boolean; isConnected: boolean }[];
  }> {
    return (await this.#request('GET', '/api/devices')) as Awaited<ReturnType<Api['devices']>>;
  }

  /** The newest signed list. The server only passes it on, so it has to be checked. */
  async deviceList(username: string): Promise<SignedDeviceList> {
    const path = `/api/users/${encodeURIComponent(username)}/devices`;
    const response = (await this.#request('GET', path)) as { list: string; signature: string };
    return { body: response.list, signature: fromBase64(response.signature) };
  }

  async putDeviceList({ body, signature }: SignedDeviceList): Promise<void> {
    await this.#request('PUT', '/api/devices', { list: body, signature: toBase64(signature) });
  }

  /** Whether this server lets accounts have more than one device. Needs no login. */
  async isLinkingOn(): Promise<boolean> {
    return ((await this.#request('GET', '/api/links')) as { isOn: boolean }).isOn;
  }

  async areCallsOn(): Promise<boolean> {
    return ((await this.#request('GET', '/api/calls')) as { isOn: boolean }).isOn;
  }

  async relayLogin(): Promise<RelayLogin> {
    return (await this.#post('/api/calls/relay')) as RelayLogin;
  }

  /** Starts linking. Returns until when the code works. */
  async startLink(id: string, offer: Bytes): Promise<number> {
    const response = await this.#post('/api/links', { id, offer: toBase64(offer) });
    return (response as { expiresAt: number }).expiresAt;
  }

  /** A message of the other device, or null if it has not written it yet. */
  async linkMessage(id: string, kind: LinkMessage): Promise<{ message: Bytes | null }> {
    const { message } = (await this.#request('GET', `/api/links/${id}/${kind}`)) as {
      message: string | null;
    };
    return { message: message === null ? null : fromBase64(message) };
  }

  async putLinkMessage(id: string, kind: LinkMessage, message: Bytes): Promise<void> {
    await this.#request('PUT', `/api/links/${id}/${kind}`, { message: toBase64(message) });
  }

  async endLink(id: string): Promise<void> {
    await this.#request('DELETE', `/api/links/${id}`);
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
    const time = Date.parse(response.headers.get('Date') ?? '');
    if (!Number.isNaN(time)) this.clockOffset = time - Date.now();
    if (!response.ok) {
      // A proxy in front of the server may answer with something other than JSON.
      const { error } = (await response.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(response.status, error ?? 'unknown_error');
    }
    return response;
  }
}

const encodeRegistration = (
  username: string,
  identity: SignedIdentity,
  signedPrekey: SignedPrekey,
  oneTimePrekeys: PublicPrekey[],
) => ({
  username,
  identityKey: toBase64(identity.identityKey),
  identityKeySignature: toBase64(identity.identityKeySignature),
  signingKey: toBase64(identity.signingKey),
  signedPrekey: encodePrekey(signedPrekey),
  oneTimePrekeys: encodePrekeys(oneTimePrekeys),
});

function decodeBundle({ signedPrekey, oneTimePrekey, ...keys }: BundleResponse): PrekeyBundle {
  return {
    identity: {
      identityKey: fromBase64(keys.identityKey),
      signingKey: fromBase64(keys.signingKey),
      identityKeySignature: fromBase64(keys.identityKeySignature),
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
