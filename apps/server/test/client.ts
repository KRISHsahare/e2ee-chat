/** A scripted chat client for the tests and the demo. Private keys never leave this class. */
import { once } from 'node:events';
import {
  type SignaturePurpose,
  exportPublicKey,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  sign,
  signPrekey,
} from '@e2ee-chat/crypto';
import { WebSocket } from 'ws';

export const ORIGIN = 'http://localhost:5173';
const REPLY_TIMEOUT_MS = 2000;

export const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
export const fromBase64 = (text: string) => new Uint8Array(Buffer.from(text, 'base64'));

export interface ServerMessage {
  type: 'message' | 'queued' | 'error' | 'prekeys' | 'typing' | 'online' | 'login' | 'devices';
  remaining?: number;
  id?: string;
  ref?: string;
  from?: string;
  payload?: string;
  queuedAt?: number;
  expiresAt?: number;
  error?: string;
  number?: number;
  list?: number;
}

export interface Bundle {
  username: string;
  identityKey: string;
  identityKeySignature: string;
  signingKey: string;
  signedPrekey: {
    keyId: number;
    createdAt: number | null;
    publicKey: string;
    signature: string;
  };
  oneTimePrekey: { keyId: number; publicKey: string } | null;
}

export async function createPrekeys(firstId: number, count: number) {
  return Promise.all(
    Array.from({ length: count }, async (_, index) => ({
      keyId: firstId + index,
      publicKey: toBase64(await exportPublicKey((await generateEcdhKeyPair()).publicKey)),
    })),
  );
}

export class Client {
  readonly username: string;
  address: string;
  cookie = '';
  /** Only for linked devices. Without it, the server takes the first one. */
  deviceId: string | undefined;
  socket: WebSocket | undefined;
  /** How many one-time prekeys the server said are left, each time it did. */
  readonly prekeyNotices: number[] = [];
  readonly #identity: CryptoKeyPair;
  readonly #signing: CryptoKeyPair;
  readonly #inbox: ServerMessage[] = [];
  #wake: () => void = () => undefined;

  private constructor(
    address: string,
    username: string,
    identity: CryptoKeyPair,
    signing: CryptoKeyPair,
  ) {
    this.address = address;
    this.username = username;
    this.#identity = identity;
    this.#signing = signing;
  }

  static async create(address: string, username: string): Promise<Client> {
    return new Client(
      address,
      username,
      await generateEcdhKeyPair(),
      await generateSigningKeyPair(),
    );
  }

  /** Creates a client that is registered and logged in. */
  static async start(address: string, username: string, prekeys = 1): Promise<Client> {
    const client = await Client.create(address, username);
    const registered = await client.post('/api/register', await client.registration(prekeys));
    if (registered.status !== 201) throw new Error(`Register: ${await registered.text()}`);
    const login = await client.logIn();
    if (login.status !== 200) throw new Error(`Login: ${await login.text()}`);
    return client;
  }

  get identityPrivateKey(): CryptoKey {
    return this.#identity.privateKey;
  }

  get signingPrivateKey(): CryptoKey {
    return this.#signing.privateKey;
  }

  async post(path: string, body?: unknown, headers: Record<string, string> = {}) {
    return this.request('POST', path, body, headers);
  }

  async request(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    return fetch(`http://${this.address}${path}`, {
      method,
      headers: {
        Origin: ORIGIN,
        Cookie: this.cookie,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  /** The public half of the two keys that belong to this device. */
  async identity() {
    const identityKey = await exportPublicKey(this.#identity.publicKey);
    return {
      identityKey: toBase64(identityKey),
      signingKey: toBase64(await exportPublicKey(this.#signing.publicKey)),
      identityKeySignature: toBase64(
        await sign(this.#signing.privateKey, 'ecdhPublicKey', identityKey),
      ),
    };
  }

  /** Signs under a label that packages/crypto does not have yet. */
  async signAs(label: string, data: Uint8Array): Promise<string> {
    const signed = Buffer.concat([Buffer.from(`${label}\0`), data]);
    const algorithm = { name: 'ECDSA', hash: 'SHA-256' };
    return toBase64(
      new Uint8Array(await crypto.subtle.sign(algorithm, this.#signing.privateKey, signed)),
    );
  }

  /** The public keys to register with. */
  async registration(prekeys = 1) {
    const identityKey = await exportPublicKey(this.#identity.publicKey);
    const signedPrekey = await exportPublicKey((await generateEcdhKeyPair()).publicKey);
    const { privateKey, publicKey } = this.#signing;
    return {
      username: this.username,
      identityKey: toBase64(identityKey),
      identityKeySignature: toBase64(await sign(privateKey, 'ecdhPublicKey', identityKey)),
      signingKey: toBase64(await exportPublicKey(publicKey)),
      signedPrekey: {
        keyId: 1,
        publicKey: toBase64(signedPrekey),
        signature: toBase64(await sign(privateKey, 'signedPrekey', signedPrekey)),
      },
      oneTimePrekeys: await createPrekeys(1, prekeys),
    };
  }

  async requestChallenge(): Promise<string> {
    const response = await this.post('/api/login/challenge', {
      username: this.username,
      ...this.#device(),
    });
    return ((await response.json()) as { challenge: string }).challenge;
  }

  /** A new signed prekey, ready to be uploaded. */
  async newPrekey(keyId: number, createdAt = Date.now()) {
    const publicKey = await exportPublicKey((await generateEcdhKeyPair()).publicKey);
    const signature = await signPrekey(this.#signing.privateKey, { keyId, createdAt, publicKey });
    return { keyId, createdAt, publicKey: toBase64(publicKey), signature: toBase64(signature) };
  }

  async signChallenge(challenge: string, purpose: SignaturePurpose = 'loginChallenge') {
    const signature = await sign(this.#signing.privateKey, purpose, fromBase64(challenge));
    return { username: this.username, challenge, signature: toBase64(signature) };
  }

  #device() {
    return this.deviceId === undefined ? {} : { deviceId: this.deviceId };
  }

  async logIn(): Promise<Response> {
    const signed = await this.signChallenge(await this.requestChallenge());
    const body = { ...signed, ...this.#device() };
    const response = await this.post('/api/login', body);
    this.cookie = response.headers.get('set-cookie')?.split(';')[0] ?? '';
    return response;
  }

  async fetchBundle(username: string): Promise<Bundle> {
    const response = await this.post(`/api/users/${username}/bundle`);
    if (response.status !== 200) throw new Error(`Bundle: ${await response.text()}`);
    return (await response.json()) as Bundle;
  }

  /** Opens the WebSocket. Rejects if the server refuses. */
  async connect(headers: Record<string, string> = {}, query = ''): Promise<void> {
    const socket = new WebSocket(`ws://${this.address}/ws${query}`, {
      headers: { Origin: ORIGIN, Cookie: this.cookie, ...headers },
    });
    this.socket = socket;
    socket.on('message', (data) => {
      const message = JSON.parse((data as Buffer).toString('utf8')) as ServerMessage;
      if (message.type === 'prekeys') {
        // Can come at any moment, so it does not take part in the order of the others.
        this.prekeyNotices.push(message.remaining ?? NaN);
        return;
      }
      this.#inbox.push(message);
      this.#wake();
    });
    await once(socket, 'open');
  }

  async disconnect(): Promise<void> {
    if (!this.socket) return;
    const closed = once(this.socket, 'close');
    this.socket.close();
    await closed;
  }

  sendRaw(message: unknown): void {
    this.socket?.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  /** Sends a payload and waits for the server to confirm it is queued. */
  async send(
    to: string,
    payload: Uint8Array,
    device?: { id: string; list: number },
  ): Promise<ServerMessage> {
    const message = { type: 'send', ref: crypto.randomUUID(), to, payload: toBase64(payload) };
    this.sendRaw({ ...message, ...(device ? { device } : {}) });
    return this.next();
  }

  ack(message: ServerMessage): void {
    this.sendRaw({ type: 'ack', id: message.id });
  }

  /** Returns the next message from the server, in order. */
  async next(): Promise<ServerMessage> {
    if (this.#inbox.length === 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`${this.username} received nothing`));
        }, REPLY_TIMEOUT_MS);
        this.#wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    const message = this.#inbox.shift();
    if (!message) throw new Error('Inbox is empty');
    return message;
  }

  /**
   * Waits until the server has processed everything sent so far, then returns how many
   * messages are waiting unread. Works because the server answers in order.
   */
  async settle(): Promise<number> {
    this.sendRaw('not json');
    while (this.#inbox.at(-1)?.error !== 'invalid_message') {
      await new Promise<void>((resolve) => (this.#wake = resolve));
    }
    this.#inbox.pop();
    return this.#inbox.length;
  }
}
