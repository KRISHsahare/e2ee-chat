/**
 * Linking a new device, from both sides. The user carries a code from the first device to the new
 * one, and a number back. The steps are described in docs/MULTIDEVICE_ARCHITECTURE.md.
 */
import {
  type Bytes,
  DecryptionError,
  InvalidMessageError,
  InvalidPublicKeyError,
  InvalidSignatureError,
  type Link,
  type LinkMessage,
  type ListOwner,
  type ListedDevice,
  type SignedDeviceList,
  type SignedIdentity,
  checkDevice,
  comparisonNumber,
  createLinkCode,
  createSignedIdentity,
  deviceIdOf,
  deviceListHash,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  importEcdhPublicKey,
  importSigningPublicKey,
  openDeviceList,
  openLink,
  openLinkMessage,
  proveDevice,
  sealLinkMessage,
  sign,
  verify,
} from '@e2ee-chat/crypto';
import type { Api } from './api.ts';
import { fromBase64, toBase64 } from './encoding.ts';
import { ApiError } from './errors.ts';
import { isUsername } from './username.ts';

const VERSION = 1;
const POLL_MS = 1000;
/** A typing mistake is likely, three are not. */
const MAX_WRONG_NUMBERS = 3;

export type LinkProblem =
  /** That is not a code. */
  | 'wrong_code'
  /** Expired, cancelled on the other device, or never there. */
  | 'ended'
  /** Another device was faster with the same code. */
  | 'already_used'
  /** Something was changed on the way, or is not what it should be. */
  | 'not_genuine'
  | 'numbers_differ'
  | 'too_many_devices'
  | 'server_full'
  /** The account already is in this browser. */
  | 'already_here'
  /** The first device removed the new one before it was ready. */
  | 'removed'
  /** The list was saved, but the new device never confirmed that it is ready. */
  | 'not_confirmed'
  | 'failed';

export type FirstDeviceStep =
  | { name: 'starting' }
  | { name: 'code'; code: string; expiresAt: number }
  /** A device has used the code. Nothing is trusted yet. */
  | { name: 'compare'; wrongNumbers: number }
  /** The user agreed. The list is signed and on its way. */
  | { name: 'saving' }
  | { name: 'waiting' }
  | { name: 'linked' }
  | { name: 'cancelled' }
  | { name: 'failed'; problem: LinkProblem };

export type NewDeviceStep =
  | { name: 'starting' }
  | { name: 'number'; username: string; number: string }
  /** The other device agreed. Logging in now. */
  | { name: 'joining'; username: string }
  | { name: 'linked'; username: string }
  | { name: 'cancelled' }
  | { name: 'failed'; problem: LinkProblem };

export class LinkError extends Error {
  override name = 'LinkError';
  readonly problem: LinkProblem;

  constructor(problem: LinkProblem) {
    super(`Linking did not work: ${problem}`);
    this.problem = problem;
  }
}

/** Shared by both sides: the current step, and asking again while the network is away. */
abstract class Linking<Step extends { name: string }> {
  readonly #listeners = new Set<() => void>();
  readonly #pollMs: number;
  protected readonly api: Api;
  #step: Step;
  #isOffline = false;
  /** Set when the user cancels or the page is closed. */
  protected isStopped = false;
  #wake: () => void = () => undefined;

  constructor(api: Api, first: Step, pollMs = POLL_MS) {
    this.api = api;
    this.#step = first;
    this.#pollMs = pollMs;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly step = (): Step => this.#step;
  /** The last request got no answer. It is repeated. */
  readonly isOffline = (): boolean => this.#isOffline;

  /** Stops asking the server, without cancelling anything. */
  close(): void {
    this.isStopped = true;
    this.#wake();
  }

  protected setStep(step: Step): void {
    this.#step = step;
    this.#notify();
  }

  /** Repeats a request until the server answers. A refusal is an answer. */
  protected async persist<T>(request: () => Promise<T>): Promise<T> {
    for (;;) {
      this.#checkStopped();
      try {
        const result = await request();
        this.#setOffline(false);
        this.#checkStopped();
        return result;
      } catch (error) {
        const isAnswer = error instanceof ApiError && error.status < 500 && error.status !== 429;
        const isFull = error instanceof ApiError && error.code === 'server_full';
        // Browsers throw a TypeError if there is no connection.
        const mayPass = error instanceof ApiError || error instanceof TypeError;
        if (isAnswer || isFull || !mayPass) throw error;
        this.#setOffline(true);
        await this.pause();
      }
    }
  }

  /** Waits for a message from the other device. */
  protected async next(link: Link, kind: LinkMessage): Promise<Bytes> {
    for (;;) {
      const { message } = await this.persist(() => this.api.linkMessage(link.id, kind));
      if (message) return openLinkMessage(link, kind, message);
      await this.pause();
    }
  }

  protected async send(link: Link, kind: LinkMessage, content: unknown): Promise<void> {
    // Encrypted once, because the server recognises a repeated request by its bytes.
    const sealed = await sealLinkMessage(link, kind, encode(content));
    await this.persist(() => this.api.putLinkMessage(link.id, kind, sealed));
  }

  protected async pause(): Promise<void> {
    if (this.isStopped) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, this.#pollMs);
      this.#wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  #checkStopped(): void {
    if (this.isStopped) throw new LinkError('ended');
  }

  #setOffline(isOffline: boolean): void {
    if (this.#isOffline === isOffline) return;
    this.#isOffline = isOffline;
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}

interface FirstDeviceOptions {
  api: Api;
  owner: ListOwner & { identity: SignedIdentity };
  /**
   * Signs a list with this device in it, and gives it to the server. The device also gets the chats
   * from before, if the user wants that.
   */
  add: (device: Omit<ListedDevice, 'addedAt'>, withChats: boolean) => Promise<SignedDeviceList>;
  remove: (id: string) => Promise<void>;
  /** Writes down what happened, for the user. */
  record: (kind: 'device-linked' | 'link-refused') => Promise<void>;
  pollMs?: number;
}

/** The side that shows the code and decides. Nothing is trusted before the numbers were compared. */
export class FirstDeviceLinking extends Linking<FirstDeviceStep> {
  readonly #options: FirstDeviceOptions;
  #link: Link | undefined;
  #number = '';
  #withChats = false;
  /** Resolves when this has come to an end. */
  readonly finished: Promise<void>;
  #confirm: () => void = () => undefined;

  constructor(options: FirstDeviceOptions) {
    super(options.api, { name: 'starting' }, options.pollMs);
    this.#options = options;
    this.finished = this.#run();
  }

  async #run(): Promise<void> {
    try {
      const device = await this.#meet();
      await new Promise<void>((resolve) => {
        this.#confirm = resolve;
        this.setStep({ name: 'compare', wrongNumbers: 0 });
      });
      if (this.isStopped) return;
      await this.#finish(device);
    } catch (error) {
      if (this.step().name === 'cancelled' || this.step().name === 'failed') return;
      if (this.isStopped) return;
      this.setStep({ name: 'failed', problem: problemOf(error) });
    }
  }

  /** Shows a code, and waits for a device that knows it. */
  async #meet(): Promise<Omit<ListedDevice, 'addedAt'>> {
    const { owner } = this.#options;
    const code = createLinkCode();
    const link = await openLink(code);
    if (!link) throw new Error('A new code is always valid');
    this.#link = link;
    const offer = await sealLinkMessage(
      link,
      'offer',
      encode({ v: VERSION, user: owner.username, account: encodeIdentity(owner.identity) }),
    );
    const expiresAt = await this.persist(() => this.api.startLink(link.id, offer));
    this.setStep({ name: 'code', code, expiresAt });

    const request = readFields(await this.next(link, 'request'), ['v', 'device', 'proof']);
    const device = {
      identity: readIdentity(request['device']),
      proof: readBytes(request['proof']),
    };
    await checkDevice(owner, device);
    const number = await comparisonNumber(link.id, owner.identity, device.identity);
    this.#number = digitsOf(number);
    return device;
  }

  /**
   * The user typed the number that the new device shows, and wants to link it. False if it is
   * another number. After too many of them, linking ends.
   */
  async approve(typed: string, withChats = false): Promise<boolean> {
    const step = this.step();
    if (step.name !== 'compare') return false;
    const digits = digitsOf(typed);
    if (digits.length !== this.#number.length) return false;
    if (digits === this.#number) {
      this.#withChats = withChats;
      this.setStep({ name: 'saving' });
      this.#confirm();
      return true;
    }
    const wrongNumbers = step.wrongNumbers + 1;
    this.setStep({ name: 'compare', wrongNumbers });
    if (wrongNumbers >= MAX_WRONG_NUMBERS) await this.refuse();
    return false;
  }

  /** The user says that the numbers differ. The other device gets nothing. */
  async refuse(): Promise<void> {
    if (this.step().name !== 'compare') return;
    this.#stopWith({ name: 'failed', problem: 'numbers_differ' });
    await this.#options.record('link-refused');
  }

  /** Until the user has agreed. After that, the device can only be removed from the list. */
  cancel(): void {
    if (!['starting', 'code', 'compare'].includes(this.step().name)) return;
    this.#stopWith({ name: 'cancelled' });
  }

  #stopWith(step: FirstDeviceStep): void {
    this.setStep(step);
    this.close();
    this.#confirm();
    // Without a connection it ends by itself after five minutes.
    if (this.#link) void this.api.endLink(this.#link.id).catch(() => undefined);
  }

  async #finish(device: Omit<ListedDevice, 'addedAt'>): Promise<void> {
    const link = this.#link;
    if (!link) throw new Error('There is no link');
    const id = await deviceIdOf(device.identity);
    // The code may have run out while the user compared. Then nothing is signed.
    await this.persist(() => this.api.linkMessage(link.id, 'request'));
    let list: SignedDeviceList;
    try {
      list = await this.persist(() => this.#options.add(device, this.#withChats));
      const { body, signature } = list;
      await this.send(link, 'answer', { v: VERSION, list: body, signature: toBase64(signature) });
    } catch (error) {
      // It cannot join any more, so it should not stay in the list.
      if (error instanceof ApiError) await this.#options.remove(id).catch(() => undefined);
      throw error;
    }
    this.setStep({ name: 'waiting' });
    let done: Bytes;
    try {
      done = await this.next(link, 'done');
    } catch (error) {
      throw error instanceof ApiError ? new LinkError('not_confirmed') : error;
    }
    const { signature } = readFields(done, ['v', 'signature']);
    const key = await importSigningPublicKey(device.identity.signingKey);
    const hash = await deviceListHash(list.body);
    if (!(await verify(key, 'deviceLinked', readBytes(signature), hash))) {
      throw new LinkError('not_confirmed');
    }
    await this.#options.record('device-linked');
    this.setStep({ name: 'linked' });
    // Only now is it of no more use to anyone.
    void this.api.endLink(link.id).catch(() => undefined);
  }
}

/** What a new device keeps until it is linked, so that it can go on after a reload. */
export interface PendingLink extends Link {
  /** Already encrypted, because the server recognises a repeated request by its bytes. */
  request: Bytes;
}

export interface NewDeviceKeys {
  identity: SignedIdentity;
  identityPrivateKey: CryptoKey;
  signingPrivateKey: CryptoKey;
  /** The identity of the account. */
  linkedTo: SignedIdentity;
  pendingLink: PendingLink;
}

/** What the new device needs from its storage and its login. */
export interface NewDeviceHost {
  keys(): Promise<NewDeviceKeys | undefined>;
  saveList(list: SignedDeviceList): Promise<void>;
  list(): Promise<SignedDeviceList | undefined>;
  /** Logs in as this device and uploads its prekeys. */
  logIn(): Promise<void>;
  finish(): Promise<void>;
}

export interface NewDeviceOptions {
  api: Api;
  /** Makes a place for a new account in this browser, or finds the one that was started. */
  host: (username: string, keys?: NewDeviceKeys) => Promise<NewDeviceHost>;
  pollMs?: number;
}

/** The side that gets the code. It makes its own keys, and only the public ones leave it. */
export class NewDeviceLinking extends Linking<NewDeviceStep> {
  readonly #options: NewDeviceOptions;
  readonly finished: Promise<void>;
  #link: Link | undefined;

  private constructor(options: NewDeviceOptions, start: { code: string } | { username: string }) {
    super(options.api, { name: 'starting' }, options.pollMs);
    this.#options = options;
    this.finished = this.#run(start);
  }

  static start(options: NewDeviceOptions, code: string): NewDeviceLinking {
    return new NewDeviceLinking(options, { code });
  }

  /** Goes on after the page was closed. */
  static resume(options: NewDeviceOptions, username: string): NewDeviceLinking {
    return new NewDeviceLinking(options, { username });
  }

  async #run(start: { code: string } | { username: string }): Promise<void> {
    try {
      const { username, host } =
        'code' in start
          ? await this.#join(start.code)
          : { username: start.username, host: await this.#options.host(start.username) };
      await this.#finish(username, host);
    } catch (error) {
      if (this.isStopped) return;
      this.setStep({ name: 'failed', problem: problemOf(error) });
    }
  }

  async #join(code: string): Promise<{ username: string; host: NewDeviceHost }> {
    const link = await openLink(code);
    if (!link) throw new LinkError('wrong_code');
    this.#link = link;
    const offer = readFields(await this.next(link, 'offer'), ['v', 'user', 'account']);
    const username = offer['user'];
    if (typeof username !== 'string' || !isUsername(username)) throw new LinkError('not_genuine');
    const linkedTo = readIdentity(offer['account']);
    await importEcdhPublicKey(linkedTo.identityKey);

    const [identityPair, signingPair] = await Promise.all([
      generateEcdhKeyPair(),
      generateSigningKeyPair(),
    ]);
    const proof = await proveDevice(signingPair.privateKey, username, linkedTo.signingKey);
    const identity = await createSignedIdentity(identityPair, signingPair);
    const request = { v: VERSION, device: encodeIdentity(identity), proof: toBase64(proof) };
    const keys: NewDeviceKeys = {
      identity,
      identityPrivateKey: identityPair.privateKey,
      signingPrivateKey: signingPair.privateKey,
      linkedTo,
      pendingLink: { ...link, request: await sealLinkMessage(link, 'request', encode(request)) },
    };
    // Saved before they are sent, so the account never gets a device whose keys are gone.
    return { username, host: await this.#options.host(username, keys) };
  }

  async #finish(username: string, host: NewDeviceHost): Promise<void> {
    const keys = await host.keys();
    if (!keys) throw new LinkError('ended');
    const { pendingLink: link, linkedTo, identity } = keys;
    this.#link = link;
    let list = await host.list();
    if (!list) {
      await this.persist(() => this.api.putLinkMessage(link.id, 'request', link.request));
      const number = await comparisonNumber(link.id, linkedTo, identity);
      this.setStep({ name: 'number', username, number });
      const answer = readFields(await this.next(link, 'answer'), ['v', 'list', 'signature']);
      list = { body: String(answer['list']), signature: readBytes(answer['signature']) };
      // The account's key comes from the message that only the code opens, never from the server.
      const { devices } = await openDeviceList({ username, identity: linkedTo }, list);
      const ownId = await deviceIdOf(identity);
      if (!devices.some(({ id }) => id === ownId)) throw new LinkError('not_genuine');
      await host.saveList(list);
    }
    this.setStep({ name: 'joining', username });
    await this.persist(() => host.logIn());
    const hash = await deviceListHash(list.body);
    const signature = await sign(keys.signingPrivateKey, 'deviceLinked', hash);
    try {
      await this.send(link, 'done', { v: VERSION, signature: toBase64(signature) });
    } catch (error) {
      // The device works, even if the other one has stopped waiting for this message.
      if (!(error instanceof ApiError)) throw error;
    }
    await host.finish();
    this.setStep({ name: 'linked', username });
  }

  /** Once the other device has agreed, only that one can remove this one again. */
  cancel(): void {
    if (this.step().name !== 'starting' && this.step().name !== 'number') return;
    this.setStep({ name: 'cancelled' });
    this.close();
    if (this.#link) void this.api.endLink(this.#link.id).catch(() => undefined);
  }
}

function problemOf(error: unknown): LinkProblem {
  if (error instanceof LinkError) return error.problem;
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'unknown_link':
        return 'ended';
      case 'link_used':
        return 'already_used';
      case 'unknown_device':
      case 'login_failed':
        return 'removed';
      case 'too_many_devices':
        return 'too_many_devices';
      case 'server_full':
        return 'server_full';
    }
  }
  const isForged = [
    DecryptionError,
    InvalidMessageError,
    InvalidPublicKeyError,
    InvalidSignatureError,
  ].some((kind) => error instanceof kind);
  if (isForged) return 'not_genuine';
  console.error(error);
  return 'failed';
}

const digitsOf = (text: string) => text.replace(/\D/g, '');

const encode = (content: unknown) => new TextEncoder().encode(JSON.stringify(content));

const encodeIdentity = (identity: SignedIdentity) => ({
  identityKey: toBase64(identity.identityKey),
  identityKeySignature: toBase64(identity.identityKeySignature),
  signingKey: toBase64(identity.signingKey),
});

/** Exactly these fields. The messages are authentic, but a modified app could have made them. */
function readFields(content: Bytes | object, names: string[]): Record<string, unknown> {
  let value: unknown = content;
  try {
    if (content instanceof Uint8Array) value = JSON.parse(new TextDecoder().decode(content));
  } catch {
    throw new LinkError('not_genuine');
  }
  const isRight =
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length === names.length &&
    names.every((name) => Object.hasOwn(value, name)) &&
    (!('v' in value) || value.v === VERSION);
  if (!isRight) throw new LinkError('not_genuine');
  return value as Record<string, unknown>;
}

function readIdentity(value: unknown): SignedIdentity {
  if (typeof value !== 'object' || value === null) throw new LinkError('not_genuine');
  const keys = readFields(value, ['identityKey', 'identityKeySignature', 'signingKey']);
  return {
    identityKey: readBytes(keys['identityKey']),
    identityKeySignature: readBytes(keys['identityKeySignature']),
    signingKey: readBytes(keys['signingKey']),
  };
}

function readBytes(value: unknown): Bytes {
  if (typeof value !== 'string') throw new LinkError('not_genuine');
  try {
    return fromBase64(value);
  } catch {
    throw new LinkError('not_genuine');
  }
}
