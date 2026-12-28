import {
  type AttachmentKey,
  type Bytes,
  DecryptionError,
  InvalidMessageError,
  InvalidPublicKeyError,
  InvalidSignatureError,
  type PublicIdentity,
  type SessionReference,
  type SignedPrekey,
  UnknownVersionError,
  acceptHandshake,
  acceptRatchet,
  attachmentId,
  createAttachmentToken,
  createSignedIdentity,
  deviceIdOf,
  openAttachment,
  openBackup,
  sealAttachment,
  sealBackup,
  sealedSize,
  signPrekey,
  exportPublicKey,
  generateEcdhKeyPair,
  generateSigningKeyPair,
  openMessage,
  accountInList,
  createRecovery,
  deviceListHash,
  openDeviceList,
  openRecovery,
  readUnverifiedHeader,
  signRecovery,
  safetyNumber,
  sealMessage,
  sessionIdFor,
  sign,
  startHandshake,
  startRatchet,
} from '@e2ee-chat/crypto';
import type {
  CallContent,
  CallIdentity,
  CallRecord,
  CallSignal,
  RelayLogin,
} from './call-content.ts';
import { Api, type Login, type LoginResult } from './api.ts';
import { parseBackup } from './backup.ts';
import { APP_VERSION, Connection, type IncomingMessage } from './connection.ts';
import { ContactDevices, Devices, type KnownDevices, type OwnDevices } from './devices.ts';
import {
  type Content,
  type FileReference,
  type ListReference,
  type MessageChange,
  LIMITS,
  cleanLine,
  decodeContent,
  decodeList,
  contentSize,
  encodeContent,
  isLifetime,
} from './content.ts';
import { equalBytes, fromBase64, fromHex, toBase64, toHex } from './encoding.ts';
import {
  ApiError,
  ConnectionLostError,
  FileError,
  IdentityChangedError,
  InvalidBackupError,
  MemberKeysError,
  OldAppError,
  OldPrekeyError,
  LockedError,
  RefusedError,
  ReplayError,
  SendError,
  TakenOverError,
  UnknownSessionError,
} from './errors.ts';
import {
  type Change,
  type GroupAction,
  type GroupState,
  type GroupVersion,
  type GroupView,
  MAX_MEMBERS,
  type MemberKeys,
  makeChange,
  openChanges,
  understandsGroup,
} from './groups.ts';
import {
  type Account,
  type ChatMessage,
  type ConversationSummary,
  KeyStore,
  type GroupInfo,
  type HistoryFile,
  type NewMessage,
  type NewPrekey,
  type Notice,
  type OneTimePrekey,
  type OutboxEntry,
  type OwnPrekey,
  type Person,
  type Problem,
  type SecurityEvent,
  type SecurityEventKind,
  type Session,
  type Settings,
  type ShownMessage,
  groupChat,
  groupIdOf,
  isImportant,
} from './key-store.ts';
import type { Effects } from './incoming.ts';
import {
  FirstDeviceLinking,
  LinkError,
  type NewDeviceHost,
  type NewDeviceKeys,
} from './linking.ts';
import { KEEP_KEYS_MS, MAX_PREKEY_AGE_MS, RENEW_PREKEY_MS } from './lifecycle.ts';
import { type PushKind, pushLabelOf } from './push-kinds.ts';
import { RESTORED, checkIdentity, checkNotBlocked, hasKeys, newMessageId } from './records.ts';
import type { SearchRules } from './search.ts';

/** Leaves room for what comes with it: a reply, a group, the list of devices. See PADDED_SIZES. */
const MAX_UNHEARD_CALLS = 50;
const MAX_CONTENT_BYTES = 31_000;
/**
 * The most that an honest server passes on: 32 KiB, in base64. The app checks it too, because a
 * hostile one could fill the storage with messages that are kept for an update. Checked before
 * decoding, so it is exact to one byte.
 */
const MAX_PAYLOAD_LENGTH = Math.ceil((32 * 1024) / 3) * 4;
const MAX_RECONNECT_DELAY_MS = 30_000;
/** So that about one member at a time makes a lost change again, also on slow connections. */
const REPEAT_MS_PER_MEMBER = 200;
const RETRY_DELAY_MS = 10_000;
/** How many users the app sends to at the same time. A message to a group is one for each member. */
const SEND_AT_ONCE = 10;
/** Asking for a contact's prekeys uses one up, so this is not repeated often. */
const OLD_PREKEY_RETRY_MS = 60 * 60_000;
/** How often we look whether keys are old enough to be replaced or deleted. */
const UPKEEP_INTERVAL_MS = 60 * 60_000;
/** While someone writes, unsent text is saved this often. */
const SAVE_DRAFTS_MS = 500;
/** Enough for any backup that a browser could have made. */
const MAX_BACKUP_BYTES = 256 * 1024 * 1024;
/** How often we tell that we are writing, and how long we believe it of others. */
const TYPING_INTERVAL_MS = 3000;
const TYPING_LIFETIME_MS = 5000;
/** The same for being online. */
const ONLINE_INTERVAL_MS = 30_000;
const ONLINE_LIFETIME_MS = 70_000;
/** The longest that a timer can wait. */
/** It holds one key and a name. */
const MAX_RECOVERY_BYTES = 10_000;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;
/** How often one message is encrypted again because the recipient's devices keep changing. */
const LIST_CHANGES_AT_ONCE = 5;
/** A device that was just linked uploads its keys soon. */
const NOT_READY_RETRY_MS = 5000;

/** Problems with the message itself. Trying again would fail in the same way. */
const PERMANENT_ERRORS = [
  DecryptionError,
  IdentityChangedError,
  InvalidMessageError,
  InvalidPublicKeyError,
  InvalidSignatureError,
  ReplayError,
  UnknownSessionError,
];

/** The server does not know us, so trying again does not help. */
const REFUSALS = ['unknown_user', 'unknown_device', 'login_failed'];

/** A login of this account. One by a device in our signed list is no surprise. */
export interface OwnLogin extends Login {
  isLinkedDevice: boolean;
}

export type ConnectionStatus =
  | 'offline'
  | 'connecting'
  | 'online'
  /** The server does not accept this account. Trying again will not help. */
  | 'refused'
  /** The server has a newer app. Only reloading the page helps. What waits is kept. */
  | 'outdated';

export interface ContactInfo {
  /** For the new keys if they changed, so the user can compare it before accepting them. */
  safetyNumber: string;
  isVerified: boolean;
  /** When the user compared it, if that was recorded. */
  verifiedAt: number | null;
  /** With new keys: whether the old ones had been compared. */
  wasVerified: boolean;
  /** The keys changed, and nothing is sent until the user accepts the new ones. */
  hasNewKeys: boolean;
  /** The new keys were announced by the old ones, with a recovery file. */
  isRecovered: boolean;
  /**
   * Messages from this user that we know were sent, because later ones arrived, but that never
   * arrived or could not be read. The newest ones cannot be noticed.
   */
  missingMessages: number;
  /** Our messages that this user's device never confirmed, although it confirmed later ones. */
  unconfirmedMessages: number;
}

/** How sure the user can be about the keys of a contact. */
export interface VerificationState {
  username: string;
  state: 'verified' | 'not-verified' | 'changed';
  verifiedAt: number | null;
  /** Messages that were sent, because later ones arrived, but that never did. */
  missingMessages: number;
}

/** About our own keys. Only numbers and dates, never a key. */
export interface KeyState {
  signedPrekeyCreatedAt: number | null;
  previousPrekeys: number;
  oneTimePrekeys: number;
  oneTimePrekeysOnServer: number;
  sessions: number;
  skippedKeys: number;
  /** Whether the server gave us our own keys when we last asked. Null before that. */
  onServer: { isOurs: boolean; checkedAt: number } | null;
}

/** A file to send, and what the page found out about it. */
export interface NewFile extends Omit<FileReference, 'token' | 'secret' | 'hash' | 'size'> {
  content: Bytes;
}

export interface ChatClientOptions {
  username: string;
  /** For example "https://chat.example", without a slash at the end. */
  serverUrl: string;
  /** Called for problems that no method call reports, such as a message that cannot be read. */
  onError?: (error: Error) => void;
  /** How many one-time prekeys to keep on the server, and when to upload more. At most 100. */
  prekeys?: { full: number; low: number };
  /** The first wait before reconnecting. It doubles each time, up to 30 seconds. */
  reconnectDelayMs?: number;
  /** The wait before trying an upload again. */
  retryFilesMs?: number;
  /** How often linking a device asks for the next message. */
  linkPollMs?: number;
  /** Replaced in tests, because Node.js does not handle cookies. */
  fetch?: typeof fetch;
  createSocket?: (url: string) => WebSocket;
}

async function openRecoveryFile(file: Bytes, code: string) {
  if (file.length > MAX_RECOVERY_BYTES) throw new InvalidMessageError('The file is too large');
  return openRecovery(code, file);
}

/** Whose account a recovery file is for. */
export const recoveryUser = async (file: Bytes, code: string): Promise<string> =>
  (await openRecoveryFile(file, code)).username;

/**
 * One user on one device. It creates and stores keys, starts encrypted sessions, sends and
 * receives messages, and reconnects when needed. The protocol is described in docs/PROTOCOL.md.
 *
 * Opening a second one for the same user, for example in another tab, stops the first.
 */
export class ChatClient {
  readonly username: string;
  readonly #options: ChatClientOptions;
  readonly #prekeyLevels: { full: number; low: number };
  readonly #api: Api;
  readonly #store: KeyStore;
  readonly #devices: Devices;
  readonly #contactDevices: ContactDevices;
  #isLinked = false;
  #linking: FirstDeviceLinking | undefined;
  #devicesRevision = 0;
  #connection: Connection | undefined;
  #pushKey: string | null | undefined;
  #offersLargeGroups = false;
  /** What the server was told about pushes since the login. */
  #push: { address: string; kinds: readonly PushKind[] } | undefined;
  /** How many one-time prekeys the server has left, as far as it told us. */
  #prekeysOnServer = 0;
  #lastTask: Promise<unknown> = Promise.resolve();
  #lastBlocks: Promise<void> = Promise.resolve();
  readonly #listeners = new Set<() => void>();
  readonly #noticeListeners = new Set<(notice: Notice) => void>();
  readonly #callListeners = new Set<(signal: CallSignal) => void>();
  /** Call messages that came before anyone listened, for example while the page was starting. */
  #unheardCalls: CallSignal[] = [];
  readonly #typing = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #lastTyping = new Map<string, number>();
  readonly #online = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #lastOnline = new Map<string, number>();
  #filesLoop: Promise<void> | undefined;
  #hasFilesWork = false;
  #filesTimer: ReturnType<typeof setTimeout> | undefined;
  /** The message whose file is being uploaded. */
  #upload: { seq: number; abort: AbortController } | undefined;
  /** Files that are being fetched, by message. Asking twice waits for the same one. */
  readonly #downloads = new Map<number, Promise<Bytes>>();
  readonly #closing = new AbortController();
  #expiryTimer: ReturnType<typeof setTimeout> | undefined;
  /** Unsent text, by chat. */
  readonly #drafts = new Map<string, string>();
  readonly #unsavedDrafts = new Set<string>();
  #draftsTimer: ReturnType<typeof setTimeout> | undefined;
  #draftsSaved: Promise<void> = Promise.resolve();
  #revision = 0;
  readonly #revisions = new Map<string, number>();
  /** Chats whose last message the server could not take. It is tried again. */
  readonly #refused = new Set<string>();
  #status: ConnectionStatus = 'offline';
  #keysOnServer: KeyState['onServer'] = null;
  #isRunning = false;
  /** False when we have no session, or do not know. */
  #isLoggedIn = false;
  #reconnectLoop: Promise<void> = Promise.resolve();
  #retryNow: () => void = () => undefined;
  #outboxLoop: Promise<void> | undefined;
  #hasOutboxWork = false;
  #outboxTimer: ReturnType<typeof setTimeout> | undefined;
  /** Groups in which we will soon make a change again. */
  readonly #lostTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #upkeepTimer: ReturnType<typeof setInterval> | undefined;
  /** Contacts whose prekey was too old, and when to ask again. */
  readonly #waitingForPrekey = new Map<string, number>();
  /** Devices without a usable prekey, and when to ask again. */
  readonly #notReady = new Map<string, number>();

  private constructor(options: ChatClientOptions, store: KeyStore) {
    this.username = options.username;
    this.#options = options;
    this.#prekeyLevels = options.prekeys ?? { full: 50, low: 10 };
    this.#api = new Api(options.serverUrl, options.fetch ?? ((...args) => fetch(...args)));
    this.#store = store;
    this.#devices = new Devices(this.username, this.#api, store, (kind, details) =>
      this.#record(kind, details),
    );
    this.#contactDevices = new ContactDevices(this.#api, store, (kind, details) =>
      this.#record(kind, details),
    );
  }

  /** Opens this user's local data. It may not have an account yet. */
  static async open(options: ChatClientOptions): Promise<ChatClient> {
    const client = new ChatClient(options, await KeyStore.open(options.username));
    if (!client.isLocked) await client.#loadDrafts();
    return client;
  }

  /** Whether this device already holds the user's keys. */
  async hasAccount(): Promise<boolean> {
    return (await this.#store.account())?.isRegistered ?? false;
  }

  /**
   * Creates all keys on this device, registers the public ones, and logs in.
   *
   * The keys are saved before they are sent, so a lost connection cannot leave an account on
   * the server whose private keys are gone. Calling this again continues where it stopped.
   */
  async signUp(): Promise<void> {
    let existing = await this.#store.account();
    // Keys for a link that never happened belong to an account of somebody else.
    if (existing?.pendingLink) {
      await this.#store.clear();
      existing = undefined;
    }
    if (existing?.isRegistered) throw new Error('This device already has an account');
    const account = existing ?? (await this.#createAccount());
    const { identity, signedPrekey, recoveryProof: proof } = account;
    const prekeys = await this.#store.oneTimePrekeys();
    try {
      if (proof) await this.#api.recover(this.username, identity, signedPrekey, prekeys, proof);
      else await this.#api.register(this.username, identity, signedPrekey, prekeys);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status >= 500 || error.status === 429) throw error;
      // An earlier attempt may have worked without us hearing back. Then the account is ours.
      const isOurs = existing && error.code === 'username_taken' && (await this.#canLogIn());
      if (!isOurs) {
        await this.#store.clear();
        throw error;
      }
    }
    await this.#store.markRegistered();
    if (proof) await this.#record('account-recovered');
    await this.logIn();
  }

  /**
   * Makes a file that can move this account to a new device if this one is lost, and the code that
   * opens it. Neither is kept. An older file stops working.
   */
  async makeRecovery(passphrase = ''): Promise<{ code: string; file: Bytes }> {
    if (this.isLocked) throw new LockedError('The app is locked');
    if (this.hasPassphrase) await this.#store.vault.confirm(passphrase);
    const { publicKey, code, file } = await createRecovery(this.username);
    await this.#devices.setRecovery(publicKey);
    await this.#record('recovery-made');
    this.#devicesChanged();
    return { code, file };
  }

  /**
   * Moves an account to this device, which makes new keys for it. All other devices are shut out.
   * If the connection breaks, signUp() continues. Changes nothing if the file or the code is wrong.
   */
  async recover(file: Bytes, code: string): Promise<void> {
    const existing = await this.#store.account();
    // The connection broke the last time.
    if (existing?.recoveryProof) return this.signUp();
    if (existing) throw new Error('This device already has an account');
    const { username, publicKey, privateKey } = await openRecoveryFile(file, code);
    if (username !== this.username) {
      throw new InvalidMessageError('The file belongs to another account');
    }
    const list = await this.#api.recoveryList(username);
    const { recovery } = await openDeviceList({ username, identity: accountInList(list) }, list);
    // A newer file has replaced this one. The server would say the same.
    if (!recovery || !equalBytes(recovery, publicKey)) throw new ApiError(403, 'recovery_refused');
    const lastList = await deviceListHash(list.body);
    await this.#createAccount((identity) =>
      signRecovery(privateKey, { username, identity, lastList }),
    );
    await this.signUp();
  }

  /** Whether this browser is a linked device. Then the keys of the account are on another one. */
  async isLinkedDevice(): Promise<boolean> {
    this.#isLinked = (await this.#account()).linkedTo !== undefined;
    return this.#isLinked;
  }

  /** The same without waiting. Known from the moment that the page shows an account. */
  get isLinked(): boolean {
    return this.#isLinked;
  }

  /**
   * Prepares this browser for being linked, or finds what was prepared before a reload. It is not an
   * account until finish() is called.
   */
  async prepareLink(keys?: NewDeviceKeys): Promise<NewDeviceHost> {
    if (await this.hasAccount()) throw new LinkError('already_here');
    if (keys) {
      await this.#store.clear();
      await this.#store.createAccount({
        ...keys,
        signedPrekey: await createSignedPrekey(keys.signingPrivateKey, 1),
        previousPrekeys: [],
        nextPrekeyId: 1,
        isRegistered: false,
      });
    }
    return {
      keys: async () => {
        const account = await this.#store.account();
        if (!account?.linkedTo || !account.pendingLink) return undefined;
        const { linkedTo, pendingLink, ...rest } = account;
        return { ...rest, linkedTo, pendingLink };
      },
      list: async () => (await this.#store.account())?.deviceList,
      saveList: (list) => this.#store.saveDeviceList(list),
      logIn: () => this.logIn(),
      finish: () => this.#store.finishLinking(),
    };
  }

  /** Whether this browser was being linked when the page was closed. */
  async isBeingLinked(): Promise<boolean> {
    return (await this.#store.account())?.pendingLink !== undefined;
  }

  /** Deletes the keys that were made for linking, unless this browser is linked by now. */
  async abandonLink(): Promise<void> {
    if (await this.isBeingLinked()) await this.#store.clear();
  }

  /**
   * Shows a code for a new device. Only on the first device, and one at a time. Asks for the
   * passphrase again, because a linked device can read everything that is sent from then on.
   */
  async startLinking(passphrase = ''): Promise<FirstDeviceLinking> {
    if (this.isLocked) throw new LockedError('The app is locked');
    if (this.#linking) throw new Error('A device is being linked already');
    const { identity, linkedTo } = await this.#account();
    if (linkedTo) throw new Error('Only the first device links others');
    if (this.hasPassphrase) await this.#store.vault.confirm(passphrase);
    const linking = new FirstDeviceLinking({
      api: this.#api,
      owner: { username: this.username, identity },
      add: async (device, withChats) => {
        const list = await this.#devices.add(device);
        if (withChats) await this.#store.promiseHistory(await deviceIdOf(device.identity));
        return list;
      },
      remove: (id) => this.#devices.remove(id),
      record: (kind) => this.#record(kind),
      ...(this.#options.linkPollMs === undefined ? {} : { pollMs: this.#options.linkPollMs }),
    });
    this.#linking = linking;
    void linking.finished.then(() => {
      this.#linking = undefined;
      this.#devicesChanged();
      this.#sendOutbox();
      this.#syncFiles();
    });
    return linking;
  }

  /** The devices in our signed list, and what the server says about them. */
  async ownDevices(): Promise<OwnDevices> {
    return this.#devices.overview();
  }

  /** Removes a linked device. The server ends its login at once. What it already has, it keeps. */
  async removeDevice(id: string): Promise<void> {
    if (this.isLocked) throw new LockedError('The app is locked');
    await this.#devices.remove(id);
    await this.#record('device-removed');
    this.#devicesChanged();
  }

  /** Goes up when the devices of this account may have changed. */
  get devicesRevision(): number {
    return this.#devicesRevision;
  }

  #devicesChanged(): void {
    this.#notReady.clear();
    this.#devicesRevision += 1;
    this.#changed();
  }

  /** Does nothing for an account that never had a list. */
  async #checkDevices(): Promise<void> {
    const { deviceList, linkedTo } = await this.#account();
    if (!deviceList && !linkedTo) return;
    await this.#devices.sync();
    this.#devicesChanged();
    // What waits for other devices of ours may be possible now, or no longer needed.
    this.#sendOutbox();
  }

  /** Proves our identity to the server by signing a challenge, then tops up the prekeys. */
  async logIn(): Promise<void> {
    const login = await this.#authenticate();
    await this.#store.rememberLogin(login.sessionId);
    await this.#oneAtATime(() => this.#renewKeys(login));
    await this.#refillPrekeys();
    await this.#checkAccount();
  }

  /** Looks for signs that someone else uses our account, or took its place. Never throws. */
  async #checkAccount(): Promise<void> {
    for (const check of [
      () => this.#devices.begin(),
      () => this.#checkDevices(),
      () => this.#checkLogins(),
      () => this.#checkOwnKeys(),
    ]) {
      // Not worth losing the connection for. The next login checks again.
      await check().catch((error: unknown) => {
        this.#report(error);
      });
    }
  }

  /** Only proves who we are. Works while the app is locked. */
  async #authenticate(): Promise<LoginResult> {
    const { signingPrivateKey, identity, linkedTo } = await this.#account();
    const deviceId = linkedTo && (await deviceIdOf(identity));
    const challenge = await this.#api.requestChallenge(this.username, deviceId);
    const signature = await sign(signingPrivateKey, 'loginChallenge', challenge);
    const login = await this.#api.logIn(this.username, challenge, signature, deviceId);
    this.#prekeysOnServer = login.oneTimePrekeysRemaining;
    this.#pushKey = login.pushKey ?? null;
    this.#offersLargeGroups = login.largeGroups === true;
    this.#isLoggedIn = true;
    return login;
  }

  /** Replaces our signed prekey when it is old, and deletes keys whose time is over. */
  async #renewKeys(login?: LoginResult): Promise<void> {
    await this.#store.forgetOldKeys();
    const { signedPrekey: current, signingPrivateKey } = await this.#account();
    let prekey: OwnPrekey = current;
    const { createdAt, keyId } = current;
    // The clock may have been wrong when it was made, so one from the future is replaced too.
    const age = createdAt === null ? Infinity : Math.abs(Date.now() - createdAt);
    if (age >= RENEW_PREKEY_MS) {
      prekey = await createSignedPrekey(signingPrivateKey, keyId + 1);
      await this.#store.replaceSignedPrekey(prekey);
      await this.#record('prekey-renewed');
    } else if (!login || login.signedPrekeyId === keyId) {
      return;
    }
    // Also repeats an upload that failed the last time.
    try {
      await this.#api.replaceSignedPrekey(prekey);
      this.#changed();
    } catch (error) {
      // Not worth losing the connection for. The next login tries again.
      if (!(error instanceof ApiError)) throw error;
      this.#report(error);
    }
  }

  /** Reports logins that are not ours. */
  async #checkLogins(): Promise<void> {
    const logins = await this.logins();
    for (const { id, isCurrent, isLinkedDevice } of logins) {
      if (isCurrent || isLinkedDevice || !(await this.#store.rememberLogin(id))) continue;
      await this.#record('other-login');
    }
    await this.#store.forgetLogins(new Set(logins.map(({ id }) => id)));
  }

  /**
   * Compares the keys that the server gives others with ours. It knows who is asking, so this finds
   * a changed database or a careless attacker, but not a server that lies to others only.
   */
  async #checkOwnKeys(): Promise<void> {
    const { identity, signedPrekey, previousPrekeys, linkedTo } = await this.#account();
    // Others get the keys of the first device, which checks them itself.
    if (linkedTo) return;
    // An older one of ours is not an attack. Its replacement may not have arrived yet.
    const ours = [signedPrekey, ...previousPrekeys];
    await this.#noteOwnKeys(await this.#api.offersOurKeys(this.username, identity, ours));
  }

  async #noteOwnKeys(isOurs: boolean): Promise<void> {
    this.#keysOnServer = { isOurs, checkedAt: Date.now() };
    this.#changed();
    if (!isOurs) await this.#record('own-keys-replaced');
  }

  /** Writes a security event down, and tells the user at once if it is important. */
  async #record(
    kind: SecurityEventKind,
    details: { user?: string; count?: number } = {},
  ): Promise<void> {
    const event = await this.#store.addSecurityEvent(kind, details);
    if (!event) return;
    this.#changed();
    if (!isImportant(event)) return;
    const { user = '' } = details;
    this.#tell({ kind: 'security', chat: user, from: user, text: '', event });
  }

  #tell(notice: Notice): void {
    for (const listener of this.#noticeListeners) listener(notice);
  }

  /** Whether the data is encrypted with a passphrase. */
  get hasPassphrase(): boolean {
    return this.#store.vault.exists;
  }

  /** Until the passphrase is entered, nothing else works. */
  get isLocked(): boolean {
    return this.#store.vault.isLocked;
  }

  /** Throws WrongPassphraseError. */
  async unlock(passphrase: string): Promise<void> {
    const failed = await this.#store.vault.unlock(passphrase);
    if (failed > 0) await this.#record('wrong-passphrase', { count: failed });
    await this.#loadDrafts();
  }

  /** Encrypts everything stored on this device except private keys, which cannot be. */
  async setPassphrase(passphrase: string): Promise<void> {
    await this.#store.vault.enable(passphrase);
    await this.#record('vault-on');
  }

  async changePassphrase(oldPassphrase: string, newPassphrase: string): Promise<void> {
    await this.#store.vault.change(oldPassphrase, newPassphrase);
    await this.#record('passphrase-changed');
  }

  async removePassphrase(passphrase: string): Promise<void> {
    await this.#store.vault.disable(passphrase);
    await this.#record('vault-off');
  }

  /** Newest first. */
  async securityEvents(): Promise<SecurityEvent[]> {
    return this.#store.securityEvents();
  }

  async markEventsSeen(): Promise<void> {
    if (await this.#store.markEventsSeen()) this.#changed();
  }

  async keyState(): Promise<KeyState> {
    const { signedPrekey, previousPrekeys } = await this.#account();
    return {
      ...(await this.#store.countKeys()),
      signedPrekeyCreatedAt: signedPrekey.createdAt,
      previousPrekeys: previousPrekeys.length,
      oneTimePrekeysOnServer: this.#prekeysOnServer,
      onServer: this.#keysOnServer,
    };
  }

  /** Everyone whose keys we know, by name. */
  async verificationStates(): Promise<VerificationState[]> {
    return Promise.all(
      (await this.#store.contacts()).map(async (contact) => ({
        username: contact.username,
        state: contact.newIdentity ? 'changed' : contact.isVerified ? 'verified' : 'not-verified',
        verifiedAt: contact.verifiedAt ?? null,
        missingMessages: await this.#store.missingMessages(contact.username),
      })),
    );
  }

  /** Where this account is logged in, according to the server. */
  async logins(): Promise<OwnLogin[]> {
    const [logins, known] = await Promise.all([this.#api.logins(), this.#devices.knownIds()]);
    const current = logins.find(({ isCurrent }) => isCurrent)?.deviceId;
    // Another login with the keys of this device is as suspicious as ever.
    return logins.map((login) => ({
      ...login,
      isLinkedDevice: login.deviceId !== current && known.has(login.deviceId),
    }));
  }

  /** Ends one login, or all except this one. */
  async endLogin(id?: string): Promise<void> {
    if (this.isLocked) throw new LockedError('The app is locked');
    await this.#api.endLogin(id);
    // Ending a login also ends pushes to its device. If that was this one, ours has to come back.
    // If this fails, the next connection does it. The login has ended all the same.
    if (this.#push) {
      const { address, kinds } = this.#push;
      await this.#api.savePush(address, kinds).catch((error: unknown) => {
        this.#report(error);
      });
    }
    await this.#record('login-ended');
    this.#changed();
  }

  /**
   * What a browser needs to accept pushes from this server only. Null if it has none, and undefined
   * before the first login.
   */
  get pushKey(): string | null | undefined {
    return this.#pushKey;
  }

  /** Whether the server has switched on new large groups. False before the first login. */
  get offersLargeGroups(): boolean {
    return this.#offersLargeGroups;
  }

  /** Lets the server wake this browser while the app is closed. */
  async savePush(address: string, kinds: readonly PushKind[]): Promise<void> {
    await this.#api.savePush(address, kinds);
    this.#push = { address, kinds };
  }

  async deletePush(): Promise<void> {
    this.#push = undefined;
    await this.#api.deletePush();
  }

  /** Ends our login on the server, and pushes. Without a connection it ends by itself after some time. */
  async logOut(): Promise<void> {
    if (!this.#isLoggedIn) return;
    this.#isLoggedIn = false;
    this.#push = undefined;
    await this.#api.logOut();
  }

  /** Deletes the account on the server, for good. The data on this device stays. */
  async deleteAccount(): Promise<void> {
    const { signingPrivateKey } = await this.#account();
    try {
      if (!this.#isLoggedIn) await this.#authenticate();
      const challenge = await this.#api.requestChallenge(this.username);
      const signature = await sign(signingPrivateKey, 'accountDeletion', challenge);
      await this.#api.deleteAccount(challenge, signature);
    } catch (error) {
      // Already deleted, for example when we did not hear the answer the last time.
      const isGone =
        error instanceof ApiError && ['unknown_user', 'login_failed'].includes(error.code);
      if (isGone) return;
      throw error;
    }
  }

  /**
   * An encrypted file with all chats, and the code that opens it. The code is not kept. It takes
   * everything out at once, so it needs the passphrase again, if there is one.
   */
  async makeBackup(passphrase = ''): Promise<{ code: string; file: Bytes }> {
    if (this.isLocked) throw new LockedError('The app is locked');
    if (this.hasPassphrase) await this.#store.vault.confirm(passphrase);
    const backup = await sealBackup(new TextEncoder().encode(await this.#store.exportBackup()));
    await this.#record('backup-made');
    return backup;
  }

  /** Adds the chats that are not here yet. Throws if the code is wrong or the file was changed. */
  async restoreBackup(file: Bytes, code: string): Promise<{ chats: number; messages: number }> {
    if (file.length > MAX_BACKUP_BYTES) throw new InvalidMessageError('The file is too large');
    const backup = await parseBackup(new TextDecoder().decode(await openBackup(code, file)));
    const added = await this.#store.importBackup(backup);
    await this.#record('backup-restored', { count: added.messages });
    this.#changed(...backup.conversations.map(({ peer }) => peer));
    this.#sendWaitingBlocks();
    return added;
  }

  /** Calls the listener after any change. Returns a function that stops it. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Calls the listener for everything the user may want to know at once. */
  readonly onNotice = (listener: (notice: Notice) => void): (() => void) => {
    this.#noticeListeners.add(listener);
    return () => this.#noticeListeners.delete(listener);
  };

  /** Calls the listener for every call message from a contact. */
  readonly onCall = (listener: (signal: CallSignal) => void): (() => void) => {
    this.#callListeners.add(listener);
    for (const signal of this.#unheardCalls.splice(0)) listener(signal);
    return () => this.#callListeners.delete(listener);
  };

  /** Goes up with every change to any conversation. */
  get revision(): number {
    return this.#revision;
  }

  /** Goes up with every change to the messages or keys of one user. */
  revisionOf(peer: string): number {
    return this.#revisions.get(peer) ?? 0;
  }

  /** Whether messages in this chat wait because of the server, and not of the connection. */
  isRefused(chat: string): boolean {
    return this.#refused.has(chat);
  }

  get status(): ConnectionStatus {
    return this.#status;
  }

  /** Connects, and stays connected until close() is called. */
  start(): void {
    if (this.#isRunning) return;
    this.#isRunning = true;
    this.#upkeepTimer = setInterval(() => {
      if (!this.#connection?.isOpen) return;
      this.#sendWaitingBlocks();
      void this.#oneAtATime(() => this.#renewKeys())
        .then(() => this.#checkOwnKeys())
        .catch((error: unknown) => {
          this.#report(error);
        });
    }, UPKEEP_INTERVAL_MS);
    void this.#oneAtATime(() => this.#readLater()).catch(this.#report);
    void this.#repeatAllLost().catch(this.#report);
    void this.#oneAtATime(() => this.#store.tellGroupsToAll())
      .then(() => {
        this.#sendOutbox();
      })
      .catch(this.#report);
    this.#reconnectLoop = this.#stayConnected();
    this.#deleteExpired();
  }

  /** Checks the connection at once, for example when the computer wakes up. */
  wake(): void {
    this.#deleteExpired();
    this.#retryNow();
    this.#connection?.checkAlive();
    this.#sendWaitingBlocks();
  }

  /** Whether a user with exactly this name exists. */
  async userExists(username: string): Promise<boolean> {
    return this.#api.userExists(username);
  }

  /**
   * Saves a message and sends it as soon as possible, even if that is after a restart. Its
   * status shows how far it got.
   */
  async send(
    to: string,
    text: string,
    options: Pick<NewMessage, 'replyTo' | 'isForwarded'> = {},
  ): Promise<ChatMessage> {
    if (to === this.username) throw new SendError('You cannot message yourself');
    checkLength({ type: 'text', text });
    const message = await this.#store.addOutgoing(to, { text, ...options });
    this.#lastTyping.delete(to);
    this.#changed(to);
    this.#sendOutbox();
    return message;
  }

  /** Sends a message that did not arrive again, as a new one. Does nothing for others. */
  async sendAgain(peer: string, seq: number): Promise<void> {
    if (!(await this.#store.replaceFailed(peer, seq))) return;
    this.#changed(peer);
    this.#sendOutbox();
    this.#syncFiles();
  }

  /**
   * Encrypts a file with a key of its own and saves it here. It is uploaded as soon as possible, and
   * only then the message with the key is sent.
   */
  async sendFile(
    to: string,
    { content, ...details }: NewFile,
    text = '',
    options: Pick<NewMessage, 'replyTo' | 'isForwarded'> = {},
  ): Promise<ChatMessage> {
    if (to === this.username) throw new SendError('You cannot message yourself');
    if (content.length === 0) throw new SendError('The file is empty');
    if (content.length > LIMITS.fileBytes) throw new SendError('The file is larger than 25 MB');
    const { key, data } = await sealAttachment(content);
    const { token } = await createAttachmentToken();
    const file: FileReference = {
      ...details,
      name: cleanLine(details.name, LIMITS.fileName),
      token: toBase64(token),
      secret: toBase64(key.secret),
      hash: toBase64(key.hash),
      size: key.size,
    };
    checkLength({ type: 'file', file, text });
    const message = await this.#store.addOutgoing(to, { text, ...options, file, data });
    this.#changed(to);
    this.#sendOutbox();
    this.#syncFiles();
    return message;
  }

  /**
   * The decrypted file of a message. It is fetched from the server the first time, and kept here.
   * Throws FileError. Nothing that was changed on the way is ever returned.
   */
  async openFile(seq: number): Promise<Bytes> {
    const found = await this.#store.file(seq);
    if (!found) throw new FileError('gone');
    if (found.data) return openAttachment(keyOf(found.file), found.data).catch(damaged);
    const running = this.#downloads.get(seq);
    if (running) return running;
    const download = this.#fetchFile(seq, found.file).finally(() => {
      this.#downloads.delete(seq);
      this.#notify();
    });
    this.#downloads.set(seq, download);
    this.#notify();
    return download;
  }

  async #fetchFile(seq: number, file: FileReference): Promise<Bytes> {
    const id = toHex(await attachmentId(fromBase64(file.token)));
    const size = sealedSize(file.size);
    const { signal } = this.#closing;
    const data = await this.#api
      .downloadFile(id, file.token, size, signal)
      .catch((error: unknown) => {
        if (error instanceof InvalidMessageError) return damaged(error);
        const isGone = error instanceof ApiError && error.status === 404;
        throw new FileError(isGone ? 'gone' : 'interrupted', { cause: error });
      });
    if (data.length < size) throw new FileError('interrupted');
    const content = await openAttachment(keyOf(file), data).catch(damaged);
    // Without space it can still be shown now, and is fetched again the next time.
    await this.#store.saveFile(seq, data).catch((error: unknown) => {
      this.#report(error);
    });
    return content;
  }

  /** Whether a file is being fetched right now. */
  isFetching(seq: number): boolean {
    return this.#downloads.has(seq);
  }

  /** Sends the file of a message to another chat, encrypted again with a new key. */
  async forwardFile(seq: number, to: string, text: string): Promise<void> {
    const found = await this.#store.file(seq);
    if (!found) throw new SendError('The file does not exist any more');
    const content = await this.openFile(seq).catch((error: unknown) => {
      throw error instanceof FileError
        ? new SendError('The file could not be fetched, so it was not forwarded')
        : error;
    });
    const { token: _, secret: _2, hash: _3, size: _4, ...details } = found.file;
    await this.sendFile(to, { ...details, content }, text, { isForwarded: true });
  }

  async #loadDrafts(): Promise<void> {
    try {
      for (const { chat, text } of await this.#store.drafts()) this.#drafts.set(chat, text);
    } catch (error) {
      this.#report(error); // The chats matter more.
    }
  }

  /** What was written in a chat and not sent. */
  draft(chat: string): string {
    return this.#drafts.get(chat) ?? '';
  }

  /** Keeps unsent text, also after a restart. An empty text is deleted at once. */
  setDraft(chat: string, text: string): void {
    if (text === this.draft(chat)) return;
    this.#unsavedDrafts.add(chat);
    if (text === '') {
      this.#drafts.delete(chat);
      void this.saveDrafts();
      return;
    }
    this.#drafts.set(chat, text);
    this.#draftsTimer ??= setTimeout(() => void this.saveDrafts(), SAVE_DRAFTS_MS);
  }

  /** Saves at once what was written last, for example before the page closes. Never throws. */
  saveDrafts(): Promise<void> {
    clearTimeout(this.#draftsTimer);
    this.#draftsTimer = undefined;
    const changed = Array.from(this.#unsavedDrafts, (chat) => ({ chat, text: this.draft(chat) }));
    this.#unsavedDrafts.clear();
    if (changed.length > 0) {
      this.#draftsSaved = this.#draftsSaved
        .then(() => this.#store.saveDrafts(changed))
        .catch((error: unknown) => {
          this.#report(error);
        });
    }
    return this.#draftsSaved;
  }

  /** Seconds that messages in a chat stay, or null if they are not deleted. */
  async timer(chat: string): Promise<number | null> {
    return this.#store.timer(chat);
  }

  /** Decides that for everyone in the chat, for messages from now on. */
  async setTimer(chat: string, expiresIn: number | null): Promise<void> {
    if (expiresIn !== null && !isLifetime(expiresIn)) {
      throw new SendError('Choose a time between 5 seconds and one year');
    }
    await this.#store.setTimer(chat, expiresIn);
    this.#changed(chat);
    this.#sendOutbox();
  }

  /** Deletes messages whose time is over, and comes back for the next ones. */
  #deleteExpired(): void {
    if (!this.#isRunning) return;
    clearTimeout(this.#expiryTimer);
    void this.#oneAtATime(() => this.#store.deleteExpired())
      .then(({ chats, next }) => {
        if (chats.size > 0) this.#changed(...chats);
        if (next === undefined || !this.#isRunning) return;
        clearTimeout(this.#expiryTimer);
        const delay = Math.min(Math.max(next - Date.now(), 0) + 1, MAX_TIMEOUT_MS);
        this.#expiryTimer = setTimeout(() => {
          this.#deleteExpired();
        }, delay);
      })
      .catch((error: unknown) => {
        this.#report(error);
      });
  }

  /** Uploads waiting files, and deletes others from the server. Never holds up other messages. */
  #syncFiles(): void {
    if (!this.#isRunning) return; // Runs again once connected.
    this.#hasFilesWork = true;
    this.#filesLoop ??= this.#runFiles();
  }

  async #runFiles(): Promise<void> {
    while (this.#hasFilesWork && this.#isRunning) {
      this.#hasFilesWork = false;
      if (!this.#connection?.isOpen) break;
      try {
        for (const seq of await this.#store.uploads()) await this.#uploadFile(seq);
        for (const token of await this.#store.removals()) {
          const id = toHex(await attachmentId(fromBase64(token)));
          await this.#api.deleteFile(id).catch((error: unknown) => {
            // Never uploaded, or deleted already.
            if (!(error instanceof ApiError && error.status === 404)) throw error;
          });
          await this.#store.forgetRemoval(token);
        }
        await this.#sendHistory();
        await this.#fetchHistory();
      } catch (error) {
        this.#report(error);
        clearTimeout(this.#filesTimer);
        this.#filesTimer = setTimeout(() => {
          this.#syncFiles();
        }, this.#options.retryFilesMs ?? RETRY_DELAY_MS);
      }
    }
    this.#filesLoop = undefined;
  }

  /** Gives the chats to devices that were linked with them. They get one encrypted file or more. */
  async #sendHistory(): Promise<void> {
    for (const device of (await this.#account()).historyFor ?? []) {
      const others = await this.#devices.others();
      const files: HistoryFile[] = [];
      try {
        if (others?.devices.some(({ id }) => id === device)) {
          const content = new TextEncoder().encode(await this.#store.exportBackup());
          for (let start = 0; start < content.length; start += LIMITS.fileBytes) {
            const { key, data } = await sealAttachment(
              content.slice(start, start + LIMITS.fileBytes),
            );
            const { id, token } = await createAttachmentToken();
            await this.#api.uploadFile(toHex(id), data, this.#closing.signal);
            const { size } = key;
            const [secret, hash] = [toBase64(key.secret), toBase64(key.hash)];
            files.push({ token: toBase64(token), secret, hash, size });
          }
        }
      } catch (error) {
        if (!uploadProblem(error)) throw error;
        this.#report(error);
        files.length = 0;
        await this.#record('history-failed');
      }
      await this.#oneAtATime(() => this.#store.finishHistoryFor(device, files));
      if (files.length === 0) continue;
      await this.#record('history-sent');
      this.#sendOutbox();
    }
  }

  /** Adds the chats that our first device put on the server for this one. */
  async #fetchHistory(): Promise<void> {
    const { historyFrom } = await this.#account();
    if (!historyFrom) return;
    const files = await Promise.all(
      historyFrom.map(async ({ token, ...key }) => {
        const id = toHex(await attachmentId(fromBase64(token)));
        return { id, token, key: keyOf(key) };
      }),
    );
    try {
      const parts: string[] = [];
      const decoder = new TextDecoder();
      for (const { id, token, key } of files) {
        const size = sealedSize(key.size);
        const data = await this.#api.downloadFile(id, token, size, this.#closing.signal);
        parts.push(decoder.decode(await openAttachment(key, data), { stream: true }));
      }
      const backup = await parseBackup(parts.join('') + decoder.decode());
      const { messages } = await this.#oneAtATime(() => this.#store.importHistory(backup));
      await this.#record('history-received', { count: messages });
      this.#changed(...backup.conversations.map(({ peer }) => peer));
    } catch (error) {
      const isGone = error instanceof ApiError && error.status === 404;
      const isBroken = [DecryptionError, InvalidMessageError, InvalidBackupError].some(
        (type) => error instanceof type,
      );
      if (!isGone && !isBroken) throw error; // Tried again.
      this.#report(error);
      await this.#record('history-failed');
    }
    await this.#store.finishHistoryFrom();
    for (const { id } of files) await this.#api.deleteFile(id).catch(this.#report);
  }

  async #uploadFile(seq: number): Promise<void> {
    const found = await this.#store.file(seq);
    if (!found?.data) return;
    const abort = new AbortController();
    this.#upload = { seq, abort };
    let problem: Problem | null = null;
    try {
      const id = toHex(await attachmentId(fromBase64(found.file.token)));
      await this.#api.uploadFile(id, found.data, abort.signal);
    } catch (error) {
      if (abort.signal.aborted) return; // Deleted, or the app was closed.
      problem = uploadProblem(error);
      if (!problem) throw error;
      this.#report(error);
    } finally {
      this.#upload = undefined;
    }
    const chat = await this.#oneAtATime(() => this.#store.finishUpload(seq, problem));
    if (chat === undefined) return;
    this.#changed(chat);
    this.#sendOutbox();
  }

  /** Stops an upload whose message is gone, and deletes what the server has of it. */
  async #afterDelete(): Promise<void> {
    if (this.#upload && !(await this.#store.uploads()).includes(this.#upload.seq)) {
      this.#upload.abort.abort();
    }
    this.#syncFiles();
  }

  /** Changes the text of one of our own messages, for everyone. */
  async editMessage(chat: string, seq: number, text: string): Promise<void> {
    checkLength({ type: 'text', text });
    await this.#change(chat, seq, ({ id, version = 0 }) => ({
      type: 'edit',
      id,
      text,
      version: version + 1,
    }));
  }

  /**
   * Deletes one of our own messages for everyone. This is a request: an app that was changed can
   * keep the text.
   */
  async deleteForAll(chat: string, seq: number): Promise<void> {
    await this.#change(chat, seq, ({ id }) => ({ type: 'delete', id }));
    await this.#afterDelete();
  }

  /** Deletes a message from this device only. */
  async deleteHere(chat: string, seq: number): Promise<void> {
    await this.#oneAtATime(() => this.#store.removeMessage(chat, seq));
    this.#changed(chat);
    await this.#afterDelete();
  }

  /** Sets our reaction to a message. Null takes it back. */
  async react(chat: string, seq: number, emoji: string | null): Promise<void> {
    await this.#change(chat, seq, ({ id }) => ({ type: 'reaction', id, emoji }));
  }

  /** In groups, only administrators can do this. */
  async pin(chat: string, seq: number, isPinned: boolean): Promise<void> {
    const group = groupIdOf(chat);
    if (group !== undefined && !(await this.#store.groupInfo(group))?.isAdmin) {
      throw new SendError('Only administrators can pin messages in a group');
    }
    await this.#change(chat, seq, ({ id }) => ({ type: 'pin', id, isPinned }));
  }

  async #change(
    chat: string,
    seq: number,
    make: (message: ChatMessage & { id: string }) => MessageChange,
  ): Promise<void> {
    if (!(await this.#store.changeForAll(chat, seq, make))) return;
    this.#changed(chat);
    this.#sendOutbox();
  }

  /** Messages that contain a text or fit the rules, newest first. It never leaves this device. */
  async search(query: string, rules?: SearchRules): Promise<ChatMessage[]> {
    return this.#store.search(query, rules);
  }

  async pinned(chat: string): Promise<ChatMessage[]> {
    return this.#store.pinned(chat);
  }

  /** How many messages have to be loaded to show this one. */
  async distanceTo(chat: string, seq: number): Promise<number> {
    return this.#store.distanceTo(chat, seq);
  }

  async setArchived(chat: string, isArchived: boolean): Promise<void> {
    await this.#store.setConversation(chat, { isArchived });
    this.#changed(chat);
  }

  /** No notifications from this chat until then. 0 ends it. */
  async mute(chat: string, mutedUntil: number): Promise<void> {
    await this.#store.setConversation(chat, { mutedUntil });
    this.#changed(chat);
  }

  async settings(): Promise<Settings> {
    return this.#store.settings();
  }

  async changeSettings(change: Partial<Settings>): Promise<void> {
    const { name, about } = change;
    await this.#store.changeSettings({
      ...change,
      ...(name === undefined ? {} : { name: cleanLine(name, LIMITS.name) }),
      ...(about === undefined ? {} : { about: cleanLine(about, LIMITS.about) }),
    });
    if (change.showsOnline === false) {
      for (const from of this.#online.keys()) this.#wentOffline(from);
    }
    this.#changed();
    this.#sendOutbox();
  }

  /** Everyone we are in contact with, or have blocked. */
  async people(): Promise<Person[]> {
    return this.#store.people();
  }

  async person(username: string): Promise<Person | undefined> {
    return this.#store.person(username);
  }

  /** Asks someone to be our contact, or agrees if they asked first. */
  async addContact(username: string): Promise<void> {
    if (username === this.username) throw new SendError('You cannot add yourself');
    await this.#store.addContact(username);
    this.#changed(username);
    this.#sendOutbox();
  }

  /**
   * Turns down a request and deletes its messages. What they send from now on is thrown away. They
   * are not told, and only see that nothing is delivered.
   */
  async declineContact(username: string): Promise<void> {
    await this.#oneAtATime(async () => {
      await this.#store.deleteConversation(username);
      await this.#store.setRelation(username, 'declined');
    });
    this.setDraft(username, '');
    this.#changed(username);
    this.#sendOutbox(); // Our other devices have to know.
  }

  /** They no longer get our name, and have to ask again before they learn what we have read. */
  async removeContact(username: string): Promise<void> {
    await this.#store.setRelation(username, 'none');
    this.#changed(username);
    this.#sendOutbox();
  }

  /** Takes effect here at once, and on the server as soon as it can be reached. */
  async setBlocked(username: string, isBlocked: boolean): Promise<void> {
    if (username === this.username) throw new SendError('You cannot block yourself');
    await this.#oneAtATime(() => this.#store.setBlocked(username, isBlocked));
    this.#changed(username);
    this.#sendOutbox();
    if (this.#connection?.isOpen) await this.#sendBlocks();
  }

  /** One at a time, or a block and its end could reach the server in the wrong order. */
  #sendBlocks(): Promise<void> {
    this.#lastBlocks = this.#lastBlocks.then(() => this.#sendBlocksOnce());
    return this.#lastBlocks;
  }

  /** The connection can outlive a request that failed, so waiting for a new one is not enough. */
  #sendWaitingBlocks(): void {
    if (this.#connection?.isOpen) void this.#sendBlocks();
  }

  /** Tells the server about blocks that it does not know yet. */
  async #sendBlocksOnce(): Promise<void> {
    try {
      for (const { username, isBlocked, isBlockPending } of await this.#store.people()) {
        if (!isBlockPending) continue;
        await this.#api.setBlocked(username, isBlocked).catch((error: unknown) => {
          // Without such a user there is nothing to block.
          if (!(error instanceof ApiError && error.code === 'unknown_user')) throw error;
        });
        await this.#store.blockIsKnown(username, isBlocked);
        this.#changed(username);
      }
    } catch (error) {
      this.#report(error); // Tried again, see #sendWaitingBlocks and the next connection.
    }
  }

  /** Tells the other user that we are writing, if the settings allow it. Not in groups. */
  async startedTyping(chat: string): Promise<void> {
    const now = Date.now();
    if (now - (this.#lastTyping.get(chat) ?? 0) < TYPING_INTERVAL_MS) return;
    this.#lastTyping.set(chat, now);
    const person = await this.#store.person(chat);
    if (person?.relation !== 'accepted' || person.isBlocked) return;
    if ((await this.#store.settings()).sendsTyping) this.#connection?.sendTyping(chat);
  }

  /** Whether the other user told us a moment ago that they are writing. */
  isTyping(peer: string): boolean {
    return this.#typing.has(peer);
  }

  async #receiveTyping(from: string): Promise<void> {
    const person = await this.#store.person(from);
    if (person?.relation !== 'accepted' || person.isBlocked || !this.#isRunning) return;
    clearTimeout(this.#typing.get(from));
    const timer = setTimeout(() => {
      this.#stoppedTyping(from);
    }, TYPING_LIFETIME_MS);
    this.#typing.set(from, timer);
    this.#notify();
  }

  #stoppedTyping(from: string): void {
    clearTimeout(this.#typing.get(from));
    if (this.#typing.delete(from)) this.#notify();
  }

  /**
   * Asks a contact whether they are online, which tells them the same about us. Called again and
   * again while their chat is open. Does nothing unless the user has turned this on.
   */
  async askOnline(chat: string): Promise<void> {
    const now = Date.now();
    if (now - (this.#lastOnline.get(chat) ?? 0) < ONLINE_INTERVAL_MS) return;
    if (!this.#connection?.isOpen || !(await this.#sharesOnline(chat))) return;
    this.#lastOnline.set(chat, now);
    this.#connection.sendOnline(chat, true);
  }

  /** Whether a contact has the app open, if both share that. */
  isOnline(peer: string): boolean {
    return this.#online.has(peer);
  }

  async #sharesOnline(username: string): Promise<boolean> {
    const person = await this.#store.person(username);
    if (person?.relation !== 'accepted' || person.isBlocked) return false;
    return (await this.#store.settings()).showsOnline;
  }

  async #receiveOnline(from: string, isAsking: boolean): Promise<void> {
    if (!(await this.#sharesOnline(from)) || !this.#isRunning) return;
    if (isAsking) this.#connection?.sendOnline(from, false);
    clearTimeout(this.#online.get(from));
    const timer = setTimeout(() => {
      this.#wentOffline(from);
    }, ONLINE_LIFETIME_MS);
    this.#online.set(from, timer);
    this.#notify();
  }

  #wentOffline(from: string): void {
    clearTimeout(this.#online.get(from));
    if (this.#online.delete(from)) this.#notify();
  }

  /** Whether this server has a relay for calls. */
  async areCallsOn(): Promise<boolean> {
    return this.#api.areCallsOn();
  }

  async relayLogin(): Promise<RelayLogin> {
    return this.#api.relayLogin();
  }

  /** The time by the clock of the server, because those of two computers can differ by minutes. */
  serverNow(): number {
    return Date.now() + this.#api.clockOffset;
  }

  /** The keys for a call with someone. Undefined if we may not call each other. */
  async callIdentity(peer: string): Promise<CallIdentity | undefined> {
    const person = await this.#store.person(peer);
    const contact = await this.#store.contact(peer);
    if (person?.relation !== 'accepted' || person.isBlocked) return undefined;
    if (!contact || contact.newIdentity) return undefined;
    const encode = (username: string, { identityKey, signingKey }: PublicIdentity) => ({
      username,
      identityKey: toBase64(identityKey),
      signingKey: toBase64(signingKey),
    });
    return {
      us: encode(this.username, identityOf(await this.#account())),
      them: encode(peer, contact.identity),
      isCompared: contact.isVerified ?? false,
    };
  }

  /** Sends a call message like any other, so it is encrypted and authenticated by the same keys. */
  async sendCall(peer: string, content: CallContent): Promise<void> {
    if (!(await this.callIdentity(peer)))
      throw new SendError(`${peer} is not a contact you can call`);
    await this.#store.queueCall(peer, content);
    this.#sendOutbox();
  }

  async recordCall(peer: string, call: CallRecord): Promise<void> {
    await this.#store.addCall(peer, call);
    this.#changed(peer);
    this.#deleteExpired();
  }

  /** Someone else than the contact was at the other end. */
  async recordRefusedCall(peer: string): Promise<void> {
    await this.#record('call-refused', { user: peer });
  }

  async group(chat: string): Promise<GroupInfo | undefined> {
    const id = groupIdOf(chat);
    return id === undefined ? undefined : this.#store.groupInfo(id);
  }

  /**
   * Creates a group and invites contacts. Returns the key of its chat. A large one can have up to
   * 50 members, but all of them need an app that understands it.
   */
  async createGroup(name: string, usernames: string[], isLarge = false): Promise<string> {
    if (isLarge && !this.#offersLargeGroups) {
      throw new SendError('This server does not offer large groups');
    }
    const version = isLarge ? 2 : 1;
    const { keys } = await this.#author();
    const nonce = toHex(crypto.getRandomValues(new Uint8Array(16)));
    const first: GroupAction = {
      do: 'create',
      name: cleanLine(name, LIMITS.name),
      about: '',
      keys,
      nonce,
    };
    const invitations = await this.#invitations(usernames, version);
    const id = await this.#changeGroup(null, [first, ...invitations], version);
    return groupChat(id);
  }

  async invite(chat: string, usernames: string[]): Promise<void> {
    const id = groupIdOf(chat);
    const stored = id === undefined ? undefined : await this.#store.group(id);
    const { version = 1, members } = (stored && this.#store.viewOf(stored)) ?? {};
    if ((members?.size ?? 0) + usernames.length > MAX_MEMBERS[version]) {
      throw new SendError(`This group can have ${String(MAX_MEMBERS[version])} members`);
    }
    await this.#changeGroup(chat, await this.#invitations(usernames, version));
  }

  /** Accepts an invitation. */
  async joinGroup(chat: string): Promise<void> {
    await this.#changeGroup(chat, [{ do: 'join' }]);
  }

  /** Leaves a group, or turns down an invitation. */
  async leaveGroup(chat: string): Promise<void> {
    await this.#changeGroup(chat, [{ do: 'leave' }]);
  }

  async removeMember(chat: string, user: string): Promise<void> {
    await this.#changeGroup(chat, [{ do: 'remove', user }]);
  }

  async setAdmin(chat: string, user: string, isAdmin: boolean): Promise<void> {
    await this.#changeGroup(chat, [{ do: 'role', user, isAdmin }]);
  }

  async describeGroup(chat: string, name: string, about: string): Promise<void> {
    await this.#changeGroup(chat, [
      { do: 'info', name: cleanLine(name, LIMITS.name), about: cleanLine(about, LIMITS.about) },
    ]);
  }

  /** Changes to groups are signed with the key of the account, which linked devices do not have. */
  async #author() {
    const { identity, signingPrivateKey, linkedTo } = await this.#account();
    if (linkedTo) throw new SendError('Groups can only be changed on your first device');
    const keys: MemberKeys = {
      identityKey: toBase64(identity.identityKey),
      signingKey: toBase64(identity.signingKey),
    };
    return { username: this.username, signingKey: keys.signingKey, signingPrivateKey, keys };
  }

  /** An invitation names the keys that we know, so that all members use the same ones. */
  async #invitations(usernames: string[], version: GroupVersion): Promise<GroupAction[]> {
    await this.#author(); // Says so first if this device cannot do it.
    const actions: GroupAction[] = [];
    for (const user of usernames) {
      const person = await this.#store.person(user);
      if (person?.relation !== 'accepted' || person.isBlocked) {
        throw new SendError(`${user} is not one of your contacts`);
      }
      if (!understandsGroup(person, version)) {
        throw new SendError(
          `${user} needs a newer version of the app for a group this large. Nobody was invited`,
        );
      }
      const contact = await this.#store.contact(user);
      checkNotBlocked(contact);
      if (!contact) throw new SendError(`The keys of ${user} are not known yet`);
      const { identityKey, signingKey } = contact.identity;
      const keys = { identityKey: toBase64(identityKey), signingKey: toBase64(signingKey) };
      actions.push({ do: 'invite', user, keys });
    }
    return actions;
  }

  /** Makes changes that build on each other. Either all of them count or none. */
  async #changeGroup(
    chat: string | null,
    actions: GroupAction[],
    version?: GroupVersion,
  ): Promise<string> {
    const id = await this.#oneAtATime(async () => {
      const known = chat === null ? undefined : groupIdOf(chat);
      const stored = known === undefined ? undefined : await this.#store.group(known);
      const view = stored && this.#store.viewOf(stored);
      if (chat !== null && !view) throw new SendError('This group is not known');
      if (stored?.restoredFrom) throw new SendError(RESTORED);
      const author = await this.#author();
      const changes: Change[] = [];
      let state: GroupState | null = view?.chain ?? null;
      for (const action of actions) {
        const made = await makeChange(state, author, action, version);
        if (!made) throw new SendError('The group does not allow this');
        changes.push(made.change);
        ({ state } = made);
      }
      if (!state) throw new SendError('There is nothing to change');
      await this.#store.saveOwnChanges(state.id, changes);
      return state.id;
    });
    this.#changed(groupChat(id));
    this.#sendOutbox();
    return id;
  }

  /** Our changes that do not count, because others changed the group at the same moment. */
  async #lostChanges(id: string): Promise<{ lost: Change[]; view: GroupView } | undefined> {
    const stored = await this.#store.group(id);
    const view = stored && this.#store.viewOf(stored);
    if (!view || stored.restoredFrom) return undefined;
    const done = new Set([...stored.settled, ...view.path.map(({ hash }) => hash)]);
    const lost = stored.changes
      .filter(({ hash, content }) => content.by === this.username && !done.has(hash))
      .sort((a, b) => a.content.number - b.content.number);
    if (lost.length === 0 || (await this.isLinkedDevice())) return undefined;
    return { lost, view };
  }

  /**
   * If many changed the group at the same moment, all but one have to do it again. After a random
   * time, or they would all collide again and flood each other.
   */
  async #repeatLostLater(id: string): Promise<void> {
    const found = await this.#lostChanges(id);
    if (!found || !this.#isRunning || this.#lostTimers.has(id)) return;
    // In kind 2, whoever accepted is in already. It is only made again so that others can build on it.
    const { version } = found.view;
    const isUrgent =
      version === 1 || found.lost.some(({ content }) => content.action.do !== 'join');
    const timer = setTimeout(
      () => {
        this.#lostTimers.delete(id);
        void this.#oneAtATime(() => this.#repeatLostChanges(id))
          .then(() => {
            this.#changed(groupChat(id));
            this.#sendOutbox();
          })
          .catch(this.#report);
      },
      Math.random() * REPEAT_MS_PER_MEMBER * found.view.members.size * (isUrgent ? 1 : 10),
    );
    this.#lostTimers.set(id, timer);
  }

  /** The app may have been closed while a change waited to be made again. */
  async #repeatAllLost(): Promise<void> {
    for (const id of await this.#store.groupIds()) await this.#repeatLostLater(id);
  }

  /** Makes our lost changes again on top of the ones that count, as far as the rules allow it. */
  async #repeatLostChanges(id: string): Promise<void> {
    const found = await this.#lostChanges(id);
    if (!found) return;
    const { lost, view } = found;
    const author = await this.#author();
    const changes: Change[] = [];
    let state: GroupState = view.chain;
    for (const { content } of lost) {
      const made = await makeChange(state, author, content.action);
      if (!made) continue; // No longer needed, or no longer allowed.
      changes.push(made.change);
      ({ state } = made);
    }
    const settled = lost.map(({ hash }) => hash);
    await this.#store.saveOwnChanges(id, changes, settled);
  }

  /**
   * Deletes the messages with one user from this device, and does not send those still waiting.
   * What we know about their keys stays, or the server could swap them without us noticing.
   */
  async deleteConversation(peer: string): Promise<void> {
    await this.#oneAtATime(() => this.#store.deleteConversation(peer));
    this.setDraft(peer, '');
    this.#changed(peer);
    await this.#afterDelete();
  }

  async conversations(): Promise<ConversationSummary[]> {
    return this.#store.conversations();
  }

  /** The newest messages of a chat, oldest first. */
  async messages(peer: string, limit = 100): Promise<ShownMessage[]> {
    return this.#store.messages(peer, limit);
  }

  async markRead(peer: string): Promise<void> {
    if (!(await this.#store.markRead(peer))) return;
    this.#deleteExpired();
    this.#changed(peer);
    this.#sendOutbox();
  }

  /** What we know about a user's keys. Undefined until the first message with them. */
  async contact(peer: string): Promise<ContactInfo | undefined> {
    const contact = await this.#store.contact(peer);
    if (!contact) return undefined;
    const identity = identityOf(await this.#account());
    return {
      safetyNumber: await safetyNumber(
        { username: this.username, identity },
        { username: peer, identity: contact.newIdentity ?? contact.identity },
      ),
      isVerified: contact.isVerified ?? false,
      verifiedAt: contact.verifiedAt ?? null,
      wasVerified: contact.wasVerified ?? false,
      hasNewKeys: contact.newIdentity !== undefined,
      isRecovered: contact.isRecovered ?? false,
      missingMessages: await this.#store.missingMessages(peer),
      unconfirmedMessages: await this.#store.unconfirmedMessages(peer),
    };
  }

  /** Records whether the user has compared the safety number. */
  async markVerified(peer: string, isVerified = true): Promise<void> {
    if (await this.#store.markVerified(peer, isVerified)) {
      await this.#record(isVerified ? 'verified' : 'unverified', { user: peer });
    }
    this.#changed(peer);
  }

  /**
   * Compares the number that the contact read out or sent another way with ours. Marks the contact
   * as verified if they are the same, and warns if they are not.
   */
  async compareSafetyNumber(
    peer: string,
    typed: string,
  ): Promise<'same' | 'different' | 'incomplete'> {
    const info = await this.contact(peer);
    const digits = typed.replace(/\D/g, '');
    const ours = info?.safetyNumber.replace(/\D/g, '');
    if (!ours || digits.length !== ours.length) return 'incomplete';
    if (digits !== ours) {
      await this.#store.markVerified(peer, false);
      await this.#record('verification-failed', { user: peer });
      this.#changed(peer);
      return 'different';
    }
    if (!info?.hasNewKeys) await this.markVerified(peer);
    return 'same';
  }

  /** Allows sending again, using the new keys. They are not verified yet. */
  async acceptNewKeys(peer: string): Promise<void> {
    await this.#oneAtATime(() => this.#store.acceptNewIdentity(peer));
    this.#waitingForPrekey.delete(peer);
    await this.#record('keys-accepted', { user: peer });
    this.#changed(peer);
  }

  /** Disconnects after finishing the messages already received. */
  async close(): Promise<void> {
    this.#isRunning = false;
    this.#linking?.close();
    clearTimeout(this.#outboxTimer);
    for (const timer of this.#lostTimers.values()) clearTimeout(timer);
    clearInterval(this.#upkeepTimer);
    for (const from of this.#typing.keys()) this.#stoppedTyping(from);
    for (const from of this.#online.keys()) this.#wentOffline(from);
    clearTimeout(this.#filesTimer);
    clearTimeout(this.#expiryTimer);
    this.#upload?.abort.abort();
    this.#closing.abort();
    this.#connection?.close();
    this.#retryNow();
    await Promise.all([this.#reconnectLoop, this.#outboxLoop, this.#filesLoop]);
    await Promise.allSettled(this.#downloads.values());
    await Promise.all([this.#lastTask, this.#lastBlocks, this.saveDrafts()]);
    this.#store.close();
  }

  /** Something about these chats changed. */
  #changed(...chats: string[]): void {
    this.#revision += 1;
    for (const chat of chats) this.#revisions.set(chat, this.revisionOf(chat) + 1);
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  #setStatus(status: ConnectionStatus): void {
    if (this.#status === status) return;
    this.#status = status;
    this.#notify();
  }

  async #stayConnected(): Promise<void> {
    let failures = 0;
    let isRepeated = false;
    while (this.#isRunning) {
      this.#setStatus('connecting');
      try {
        const wasLoggedIn = this.#isLoggedIn;
        if (!wasLoggedIn) await this.logIn();
        this.#connection = await this.#connect();
        failures = 0;
        isRepeated = false;
        this.#setStatus('online');
        void this.#sendBlocks();
        this.#sendOutbox();
        this.#syncFiles();
        // The list may have changed while we were away.
        if (wasLoggedIn) this.#lookAtDevices();
        await this.#connection.closed;
        if (this.#connection.isOutdated) {
          this.#setStatus('outdated');
          return;
        }
      } catch (error) {
        if (error instanceof ApiError && REFUSALS.includes(error.code)) {
          if (error.code === 'login_failed') {
            // Once can be a challenge that expired, for example while the computer slept. Twice
            // means that the server checks our signature with a key that is not ours.
            if (!isRepeated) {
              isRepeated = true;
              continue;
            }
            await this.#noteOwnKeys(false).catch((problem: unknown) => {
              this.#report(problem);
            });
          }
          if (error.code === 'unknown_user') {
            await this.#record('login-refused').catch((problem: unknown) => {
              this.#report(problem);
            });
          }
          this.#setStatus('refused');
          return;
        }
        // Browsers do not say why a WebSocket failed. The session may have expired.
        this.#isLoggedIn = false;
      }
      this.#setStatus('offline');
      failures += 1;
      await this.#waitToReconnect(failures);
    }
  }

  async #connect(): Promise<Connection> {
    const url = `${this.#options.serverUrl.replace(/^http/, 'ws')}/ws?app=${String(APP_VERSION)}`;
    const socket = this.#options.createSocket?.(url) ?? new WebSocket(url);
    const connection = await Connection.open(socket, {
      onMessage: (message) => {
        void this.#oneAtATime(() => this.#receive(message));
      },
      onPrekeys: (remaining) => {
        this.#prekeysOnServer = remaining;
        void this.#oneAtATime(() => this.#refillPrekeys()).catch((error: unknown) => {
          this.#report(error); // The server tells us again after the next use or connection.
        });
      },
      onLogin: () => {
        void this.#checkAccount();
      },
      onDevices: () => {
        this.#lookAtDevices();
      },
      onTyping: (from) => {
        void this.#receiveTyping(from).catch((error: unknown) => {
          this.#report(error);
        });
      },
      onOnline: (from, isAsking) => {
        void this.#receiveOnline(from, isAsking).catch((error: unknown) => {
          this.#report(error);
        });
      },
      onError: (error) => {
        this.#options.onError?.(error);
      },
    });
    // close() may have been called while we were connecting.
    if (!this.#isRunning) connection.close();
    return connection;
  }

  #lookAtDevices(): void {
    void this.#checkDevices().catch((error: unknown) => {
      this.#report(error); // The next connection checks again.
    });
  }

  /** Waits longer after each failure, with some randomness so clients do not all return at once. */
  async #waitToReconnect(failures: number): Promise<void> {
    if (!this.#isRunning) return;
    const first = this.#options.reconnectDelayMs ?? 1000;
    const delay = Math.min(first * 2 ** (failures - 1), MAX_RECONNECT_DELAY_MS);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, delay * (0.5 + Math.random() / 2));
      this.#retryNow = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  /** Starts sending what is in the outbox, or makes sure a run in progress sees new entries. */
  #sendOutbox(): void {
    if (!this.#isRunning) return; // Runs again once connected.
    this.#hasOutboxWork = true;
    this.#outboxLoop ??= this.#runOutbox();
  }

  async #runOutbox(): Promise<void> {
    while (this.#hasOutboxWork && this.#isRunning) {
      this.#hasOutboxWork = false;
      try {
        await this.#sendOutboxOnce();
      } catch (error) {
        this.#report(error);
        this.#retryOutboxLater();
      }
    }
    this.#outboxLoop = undefined;
  }

  /**
   * Sends to several users at once, but one entry at a time to each, waiting for each
   * confirmation, so that their messages arrive in order. An entry leaves the outbox only when
   * confirmed. If the answer is lost, the same message is sent again, and the recipient ignores the
   * copy because it has the same ID.
   */
  async #sendOutboxOnce(): Promise<void> {
    const now = Date.now();
    /** Users, and single devices as "user/device". */
    const blocked = new Set<string>(
      [...this.#waitingForPrekey].flatMap(([peer, until]) => (until > now ? [peer] : [])),
    );
    if (blocked.size > 0) this.#retryOutboxLater(OLD_PREKEY_RETRY_MS);
    // Each user has a lane of their own, so what goes to one of them still arrives in order.
    const lanes = Map.groupBy(await this.#store.outbox(), ({ peer }) => peer).values();
    let isStopped = false;
    const work = async () => {
      for (const lane of lanes) {
        for (const entry of lane) {
          if (isStopped || blocked.has(entry.peer)) break;
          if (!(await this.#trySending(entry, blocked))) isStopped = true;
        }
        if (isStopped) return;
      }
    };
    const workers = Array.from({ length: SEND_AT_ONCE }, () =>
      work().catch((error: unknown) => {
        isStopped = true;
        this.#report(error);
        this.#retryOutboxLater();
      }),
    );
    // All of them, or the next run could send to someone while this one still does.
    await Promise.all(workers);
  }

  /** Returns false if nothing more should be sent now, to anyone. */
  async #trySending(entry: OutboxEntry, blocked: Set<string>): Promise<boolean> {
    if (!this.#connection?.isOpen) return false;
    try {
      await this.#sendEntry(entry, blocked, this.#connection);
    } catch (error) {
      const problem = permanentProblem(error);
      if (problem) {
        if (error instanceof IdentityChangedError) await this.#blockChanged(entry.peer, error);
        await this.#store.markFailed(entry, problem);
        this.#changed(entry.peer, chatOf(entry));
        this.#report(error);
      } else if (error instanceof ConnectionLostError) {
        return false; // Continues after reconnecting.
      } else if (error instanceof OldPrekeyError) {
        this.#waitingForPrekey.set(entry.peer, Date.now() + OLD_PREKEY_RETRY_MS);
        blocked.add(entry.peer);
        this.#retryOutboxLater(OLD_PREKEY_RETRY_MS);
        this.#report(error);
        await this.#record('old-prekey', { user: entry.peer });
      } else {
        this.#retryOutboxLater();
        if (error instanceof RefusedError) {
          this.#refused.add(chatOf(entry));
          this.#notify();
        }
        // A full queue only concerns this recipient. Anything else concerns every message.
        if (!(error instanceof RefusedError && error.code === 'queue_full')) return false;
        blocked.add(entry.peer);
      }
    }
    return true;
  }

  async #sendEntry(
    entry: OutboxEntry,
    blocked: Set<string>,
    connection: Connection,
  ): Promise<void> {
    const { peer } = entry;
    const hasPushes = this.#pushKey && peer !== this.username;
    const about = hasPushes ? pushLabelOf(entry.content, peer) : undefined;
    for (let attempt = 0; attempt < LIST_CHANGES_AT_ONCE; attempt++) {
      const ready = await this.#oneAtATime(() => this.#prepare(entry));
      if (!ready) return;
      let expiresAt = 0;
      let isComplete = !ready.isWaiting;
      try {
        for (const { device, payload } of ready.copies) {
          if (!payload) continue;
          if (blocked.has(`${peer}/${device}`)) {
            isComplete = false;
            continue;
          }
          try {
            const target = ready.list === null ? undefined : { id: device, list: ready.list };
            expiresAt = (await connection.send(peer, payload, target, about)) ?? 0;
          } catch (error) {
            // A device that is never used must not hold up the others.
            if (ready.list === null || !isRefusal(error, 'queue_full')) throw error;
            blocked.add(`${peer}/${device}`);
            isComplete = false;
            this.#retryOutboxLater();
            continue;
          }
          if (ready.list !== null) await this.#store.markCopySent(entry, device);
        }
      } catch (error) {
        if (!isRefusal(error, 'devices_changed') && !isRefusal(error, 'unknown_device'))
          throw error;
        // The list has changed since we made the copies. The missing ones are made now.
        if (peer === this.username) await this.#checkDevices();
        else await this.#contactDevices.of(peer, true);
        continue;
      }
      if (!isComplete) return;
      await this.#store.markSent(entry, expiresAt);
      if (this.#refused.delete(chatOf(entry))) this.#notify();
      if (entry.messageSeq === null) return; // Receipts are not shown.
      this.#changed(chatOf(entry));
      if ('expiresIn' in entry.content) this.#deleteExpired();
      return;
    }
    this.#retryOutboxLater();
  }

  async #blockChanged(peer: string, { newIdentity }: IdentityChangedError): Promise<void> {
    const isRecovered = await this.#contactDevices.wasAnnounced(peer, newIdentity);
    if (await this.#store.blockChangedIdentity(peer, newIdentity, isRecovered)) {
      await this.#record('keys-changed', { user: peer });
    }
  }

  #retryOutboxLater(delay = RETRY_DELAY_MS): void {
    clearTimeout(this.#outboxTimer);
    this.#outboxTimer = setTimeout(() => {
      this.#sendOutbox();
    }, delay);
  }

  /**
   * The encrypted copies of an outbox entry, or null if it must no longer be sent. Makes those that
   * are missing. Without a list number there is only one, in message format 3.
   */
  async #prepare(entry: OutboxEntry): Promise<Prepared | null> {
    const { peer } = entry;
    const contact = await this.#store.contact(peer);
    checkNotBlocked(contact);
    // The keys may have changed, and been accepted, since the outbox was read.
    const current = await this.#store.waiting(entry);
    if (!current) return null;
    if (current.expects && contact && !hasKeys(contact.identity, current.expects)) {
      throw new MemberKeysError(`The group knows other keys for ${peer}`);
    }
    const isOwn = peer === this.username;
    // Encrypted by a version of the app that did not know several devices. The first one gets it.
    if (current.payload) {
      return { copies: [{ device: '', payload: current.payload }], list: null, isWaiting: false };
    }
    const account = await this.#account();
    const ours = await this.#devices.others();
    const theirs = isOwn ? ours : ours && (await this.#contactDevices.of(peer));
    if (!ours || !theirs) {
      if (isOwn) return { copies: [], list: null, isWaiting: false };
      // Contacts would take the keys of a linked device for a swapped identity.
      if (account.linkedTo) throw new OldAppError(`The app of ${peer} knows no linked devices`);
      const payload = await this.#sealForUser(current);
      return { copies: [{ device: '', payload }], list: null, isWaiting: false };
    }
    if (current.expects && !hasKeys(theirs.identity, current.expects)) {
      throw new MemberKeysError(`The group knows other keys for ${peer}`);
    }
    const targets = theirs.devices.filter(
      ({ id }) => current.device === undefined || id === current.device,
    );
    const old = (current.copies ?? []).filter(({ device }) =>
      targets.some(({ id }) => id === device),
    );
    const missing = targets.filter(({ id }) => !old.some(({ device }) => device === id));
    const made = await this.#sealForDevices(current, account, ours, theirs, missing);
    // A contact's device that has no keys yet gets nothing. One of ours can wait for them.
    const isWaiting = (isOwn || current.device !== undefined) && made.length < missing.length;
    if (isWaiting) this.#retryOutboxLater(NOT_READY_RETRY_MS);
    return { copies: [...old, ...made], list: theirs.number, isWaiting };
  }

  /** Encrypts one copy for each device, and saves all of them with the sessions, or none. */
  async #sealForDevices(
    entry: OutboxEntry,
    account: Account,
    ours: KnownDevices,
    theirs: KnownDevices,
    devices: KnownDevices['devices'],
  ): Promise<{ device: string; payload: Bytes }[]> {
    if (devices.length === 0) return [];
    const { peer, content } = entry;
    const isOwn = peer === this.username;
    const sessions = new Map<string, Session>();
    for (const { id } of devices) {
      const session = await this.#store.sendingSession(peer, id);
      if (session) sessions.set(id, session);
    }
    const prekeyIds: Record<string, number> = {};
    const started = devices.filter(
      ({ id }) => !sessions.has(id) && (this.#notReady.get(id) ?? 0) <= Date.now(),
    );
    const withoutPrekey: string[] = [];
    if (started.length > 0) {
      const bundles = await this.#api.fetchBundles(peer);
      const contact = isOwn ? undefined : await this.#store.contact(peer);
      const known = { ...(isOwn ? account.prekeyIds : contact?.prekeyIds) };
      const { firstId } = theirs;
      if (contact?.prekeyId !== undefined) known[firstId] ??= contact.prekeyId;
      for (const { id, identity } of started) {
        const bundle = bundles.get(id);
        if (!bundle) {
          this.#notReady.set(id, Date.now() + NOT_READY_RETRY_MS);
          continue;
        }
        const { keyId, createdAt } = bundle.signedPrekey;
        if (isOldPrekey(bundle.signedPrekey, known[id])) {
          // Others must not wait for a device that was not used for a long time.
          if (devices.length === 1)
            throw new OldPrekeyError(`The server offers an old key of ${peer}`);
          this.#notReady.set(id, Date.now() + OLD_PREKEY_RETRY_MS);
          await this.#record('old-prekey', { user: peer });
          continue;
        }
        // With the keys from the signed list, whatever the server says.
        const { secret, sessionId, handshake } = await startHandshake(account, {
          ...bundle,
          identity,
        });
        sessions.set(id, {
          peer,
          device: id,
          id: toHex(sessionId),
          ratchet: await startRatchet(secret, bundle.signedPrekey.publicKey, 4),
          handshake,
        });
        if (createdAt !== null) prekeyIds[id] = keyId;
        if (!bundle.oneTimePrekey) withoutPrekey.push(id);
      }
    }

    const messageId = entry.messageId ?? newMessageId();
    const text = encodeContent(content, { number: ours.number, hash: ours.hash });
    const next: Session[] = [];
    const copies: { device: string; payload: Bytes }[] = [];
    for (const { id, identity } of devices) {
      const session = sessions.get(id);
      if (!session) continue;
      const { message: payload, state: ratchet } = await sealMessage(
        session.ratchet,
        {
          senderId: this.username,
          recipientId: peer,
          sender: ours.identity,
          recipient: theirs.identity,
          devices: { sender: account.identity, recipient: identity },
        },
        referenceTo(session),
        text,
        fromHex(messageId),
      );
      next.push({ ...session, ratchet });
      copies.push({ device: id, payload });
    }
    if (copies.length === 0) {
      if (isOwn || entry.device !== undefined) return [];
      // At least the first device of a contact always has keys.
      throw new OldPrekeyError(`No device of ${peer} has keys that can be used`);
    }
    const all = [...(entry.copies ?? []), ...copies];
    await this.#store.saveSealed({ ...entry, messageId, copies: all }, messageId, next, prekeyIds);
    if (started.some(({ id }) => sessions.has(id)) && !isOwn) {
      this.#waitingForPrekey.delete(peer);
      await this.#record('session-started', { user: peer });
      if (withoutPrekey.length > 0) await this.#record('no-one-time-prekey', { user: peer });
    }
    return copies;
  }

  /** Encrypts an outbox entry in message format 3, starting a session first if needed. */
  async #sealForUser(entry: OutboxEntry): Promise<Bytes> {
    const { peer, content, expects } = entry;
    const session =
      (await this.#store.sendingSession(peer, '')) ?? (await this.#startSession(peer));
    const recipient = (await this.#store.contact(peer))?.identity;
    if (!recipient) throw new UnknownSessionError(`No identity is saved for ${peer}`);
    if (expects && !hasKeys(recipient, expects)) {
      throw new MemberKeysError(`The group knows other keys for ${peer}`);
    }
    const { identity } = await this.#account();
    const messageId = entry.messageId ?? newMessageId();
    const { message: payload, state: ratchet } = await sealMessage(
      session.ratchet,
      { senderId: this.username, recipientId: peer, sender: identity, recipient },
      referenceTo(session),
      encodeContent(content),
      fromHex(messageId),
    );
    await this.#store.saveSealed({ ...entry, payload }, messageId, [{ ...session, ratchet }]);
    return payload;
  }

  readonly #report = (error: unknown): void => {
    if (error instanceof TakenOverError) void this.close();
    this.#options.onError?.(error instanceof Error ? error : new Error(String(error)));
  };

  async #createAccount(prove?: (identity: PublicIdentity) => Promise<Bytes>): Promise<Account> {
    const [identityPair, signingPair] = await Promise.all([
      generateEcdhKeyPair(),
      generateSigningKeyPair(),
    ]);
    const identity = await createSignedIdentity(identityPair, signingPair);
    const account: Account = {
      identity,
      ...(prove ? { recoveryProof: await prove(identity) } : {}),
      identityPrivateKey: identityPair.privateKey,
      signingPrivateKey: signingPair.privateKey,
      signedPrekey: await createSignedPrekey(signingPair.privateKey, 1),
      previousPrekeys: [],
      nextPrekeyId: 1,
      isRegistered: false,
    };
    await this.#store.createAccount(account);
    await this.#store.addPrekeys(await generatePrekeys(this.#prekeyLevels.full));
    return account;
  }

  async #account(): Promise<Account> {
    const account = await this.#store.account();
    if (!account) throw new Error('There is no account on this device');
    return account;
  }

  async #canLogIn(): Promise<boolean> {
    try {
      await this.logIn();
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'login_failed') return false;
      throw error;
    }
  }

  async #refillPrekeys(): Promise<void> {
    const { full, low } = this.#prekeyLevels;
    if (this.#prekeysOnServer >= low) return;
    // Saved before they are uploaded, so the server never offers a key we do not have.
    const prekeys: OneTimePrekey[] = await this.#store.addPrekeys(
      await generatePrekeys(full - this.#prekeysOnServer),
    );
    this.#prekeysOnServer = await this.#api.uploadPrekeys(prekeys);
  }

  async #startSession(peer: string): Promise<Session> {
    const bundle = await this.#api.fetchBundle(peer);
    const contact = await this.#store.contact(peer);
    checkIdentity(peer, contact?.identity, bundle.identity);
    const { secret, sessionId, handshake } = await startHandshake(await this.#account(), bundle);
    const { keyId, createdAt } = bundle.signedPrekey;
    if (isOldPrekey(bundle.signedPrekey, contact?.prekeyId)) {
      throw new OldPrekeyError(`The server offers an old key of ${peer}`);
    }
    const session: Session = {
      peer,
      device: '',
      id: toHex(sessionId),
      ratchet: await startRatchet(secret, bundle.signedPrekey.publicKey),
      handshake,
    };
    // Saved before anything is sent, so we can always read the reply.
    await this.#store.saveNewSession(
      session,
      bundle.identity,
      createdAt === null ? undefined : keyId,
    );
    this.#waitingForPrekey.delete(peer);
    await this.#record('session-started', { user: peer });
    if (!bundle.oneTimePrekey) await this.#record('no-one-time-prekey', { user: peer });
    return session;
  }

  /** Decrypts, saves and then acknowledges one message. Never throws. */
  async #receive({ id, from, payload }: IncomingMessage): Promise<void> {
    try {
      const { effects, sender } = await this.#openAndSave(from, payload);
      this.#connection?.acknowledge(id);
      this.#changed(from, ...(effects?.chats ?? []));
      if (effects?.notice) this.#tell(effects.notice);
      if (effects?.hasHistory) this.#syncFiles();
      if (effects?.call && sender) await this.#hearCall(from, effects.call, sender);
      if (from === this.username) this.#deleteExpired();
      this.#sendOutbox(); // Tells the sender that the message arrived.
    } catch (error) {
      this.#report(error);
      if (error instanceof UnknownVersionError) {
        // Not damaged, only too new. Without room for it, the server keeps it.
        const isSaved = await this.#store.saveForLater(from, id, payload).catch(() => false);
        if (!isSaved) return;
        this.#connection?.acknowledge(id);
        this.#changed(from);
        return;
      }
      // A message that can never be read is acknowledged, or it would block the queue for good.
      // After other errors, such as a full disk, the server keeps it and sends it again.
      if (!PERMANENT_ERRORS.some((type) => error instanceof type)) return;
      const problem = error instanceof IdentityChangedError ? 'identity_changed' : 'unreadable';
      try {
        if (error instanceof IdentityChangedError) await this.#blockChanged(from, error);
        // Between our own devices there is no chat that could show it.
        if (from !== this.username) await this.#store.saveUnreadable(from, id, problem);
        if (error instanceof ReplayError) {
          await this.#record('replay-refused', { user: from });
        } else if (problem === 'unreadable') {
          await this.#recordUnreadable(from);
        }
        this.#connection?.acknowledge(id);
        this.#changed(from);
        this.#sendOutbox(); // Marks waiting messages as not sent if the peer is blocked now.
      } catch (storeError) {
        this.#report(storeError);
      }
    }
  }

  /** Before the next message is read, so that they are heard in their order. */
  async #hearCall(peer: string, content: CallContent, sender: PublicIdentity): Promise<void> {
    const identity = await this.callIdentity(peer);
    if (!identity) return;
    // The call is bound to these keys, so they have to be those that protected the message.
    const { identityKey, signingKey } = identity.them;
    if (identityKey !== toBase64(sender.identityKey)) return;
    if (signingKey !== toBase64(sender.signingKey)) return;
    if (this.#callListeners.size === 0) {
      this.#unheardCalls = [...this.#unheardCalls, { peer, content, identity }].slice(
        -MAX_UNHEARD_CALLS,
      );
      return;
    }
    for (const listener of this.#callListeners) listener({ peer, content, identity });
  }

  /** The server can invent senders, so only those we know are named. The others share one event. */
  async #recordUnreadable(from: string): Promise<void> {
    const isKnown = (await this.#store.contact(from)) !== undefined;
    await this.#record('decryption-failed', isKnown ? { user: from } : {});
  }

  /** The sender is the account whose keys protected the message. Nothing for a repeated message. */
  async #openAndSave(
    from: string,
    encodedPayload: string,
  ): Promise<{ effects?: Effects; sender?: PublicIdentity }> {
    if (encodedPayload.length > MAX_PAYLOAD_LENGTH) {
      throw new InvalidMessageError('The message is larger than any can be');
    }
    const payload = fromBase64(encodedPayload);
    const { session: reference, messageId, devices } = readUnverifiedHeader(payload);
    // The server repeats a message when our acknowledgement was lost.
    if (await this.#store.isHandled(from, toHex(messageId))) return {};

    const isOwn = from === this.username;
    const source = devices && (await this.#sourceOf(from, devices.sender));
    const handshake = reference.type === 'handshake' ? reference.handshake : null;
    const sessionId = toHex(
      reference.type === 'handshake'
        ? await sessionIdFor(reference.handshake.ephemeralKey)
        : reference.sessionId,
    );
    const device = source?.id ?? '';
    const known = await this.#store.findKeys(
      from,
      device,
      sessionId,
      handshake?.oneTimePrekeyId ?? null,
    );
    const { listSince = Infinity } = known.contact ?? {};
    if (!source && (isOwn || listSince < Date.now() - KEEP_KEYS_MS)) {
      throw new UnknownSessionError(`Messages from ${from} always name a device by now`);
    }
    const account = await this.#account();

    let { ratchet } = known.session ?? {};
    // In format 4 the signed list says whose device this is, and otherwise the handshake.
    let sender = source ? source.account : known.contact?.identity;
    if (!ratchet) {
      if (!handshake) throw new UnknownSessionError('The message belongs to an unknown session');
      checkIdentity(from, source ? source.identity : sender, handshake.identity);
      if (known.hasEnded) {
        throw new ReplayError('The message starts a session that has ended');
      }
      const isMissingPrekey = handshake.oneTimePrekeyId !== null && !known.oneTimePrekey;
      const signedPrekey = [account.signedPrekey, ...account.previousPrekeys].find(
        ({ keyId }) => keyId === handshake.signedPrekeyId,
      );
      if (!signedPrekey || isMissingPrekey) {
        throw new UnknownSessionError('The message uses a prekey this device does not have');
      }
      const { secret } = await acceptHandshake(
        account,
        {
          signedPrekey: signedPrekey.privateKey,
          oneTimePrekey: known.oneTimePrekey?.privateKey ?? null,
        },
        handshake,
      );
      ratchet = await acceptRatchet(secret, signedPrekey, source ? 4 : 3);
      sender ??= handshake.identity;
    }
    if (!sender) throw new UnknownSessionError(`No identity is saved for ${from}`);

    const { header, text, state } = await openMessage(
      ratchet,
      {
        senderId: from,
        recipientId: this.username,
        sender,
        recipient: identityOf(account),
        ...(source ? { devices: { sender: source.identity, recipient: account.identity } } : {}),
      },
      payload,
    );
    const decoded = decodeContent(text);
    // Only our own devices may tell us what we did.
    const content: Content = decoded.type === 'own' && !isOwn ? { type: 'unsupported' } : decoded;
    // The signatures have to be checked first, because the database does not wait for that.
    const log = groupLogIn(content);
    if ((content.type === 'text' || content.type === 'file') && !content.in) {
      this.#stoppedTyping(from);
    }
    const message = {
      peer: from,
      ...(source ? { device } : {}),
      id: toHex(header.messageId),
      // The sender's clock may be wrong, but a message cannot come from the future.
      sentAt: Math.min(header.sentAt, Date.now()),
      content,
      // Only a message that was skipped uses up one of these keys.
      ...(state.skippedKeys.length < ratchet.skippedKeys.length ? { isLate: true as const } : {}),
      ...(log ? { changes: await openChanges(log.changes) } : {}),
    };
    // The sender has the session, so our own messages no longer need the handshake.
    const session: Session = {
      ...known.session,
      peer: from,
      device,
      id: sessionId,
      ratchet: state,
      handshake: null,
    };
    const usedPrekeyId = known.session ? null : (handshake?.oneTimePrekeyId ?? null);
    const effects = await this.#store.saveReceived(message, session, sender, usedPrekeyId);
    if (!known.session && !isOwn) await this.#record('session-started', { user: from });
    if (state.skippedKeys.length > ratchet.skippedKeys.length && !isOwn) {
      const count = await this.#store.missingMessages(from);
      if (count > 0) await this.#record('messages-missing', { user: from, count });
    }
    // Whatever goes wrong from here on, the message itself is saved. The next one tries again.
    if (source) await this.#compareList(from, decodeList(text)).catch(this.#report);
    if (log) await this.#repeatLostLater(log.group).catch(this.#report);
    return { effects, sender };
  }

  /** Which device a message claims to come from. Only one in the signed list is good enough. */
  async #sourceOf(
    from: string,
    id: string,
  ): Promise<{ id: string; identity: PublicIdentity; account: PublicIdentity }> {
    const isOwn = from === this.username;
    const find = (known: KnownDevices | undefined) => {
      const device = known?.devices.find((one) => one.id === id);
      return device && known && { id, identity: device.identity, account: known.identity };
    };
    const known = find(await (isOwn ? this.#devices.others() : this.#contactDevices.known(from)));
    if (known) return known;
    // It may be new. If it was removed, the server has a list without it.
    if (isOwn) await this.#checkDevices();
    else await this.#contactDevices.of(from, true);
    const added = find(await (isOwn ? this.#devices.others() : this.#contactDevices.known(from)));
    if (!added) throw new UnknownSessionError(`This is not a device of ${from}`);
    return added;
  }

  /**
   * Every message says which list the sender has. This way we notice if the server keeps a newer one
   * back, for example to hide that a device was removed.
   */
  async #compareList(from: string, claimed: ListReference | undefined): Promise<void> {
    if (!claimed) return;
    const isOwn = from === this.username;
    const read = () => (isOwn ? this.#devices.others() : this.#contactDevices.known(from));
    let known = await read();
    if (known && claimed.number > known.number) {
      if (isOwn) await this.#checkDevices();
      else await this.#contactDevices.of(from, true);
      known = await read();
    }
    if (!known || claimed.number < known.number) return; // Theirs is older, so they will hear of it.
    if (claimed.number === known.number && claimed.hash === known.hash) return;
    if (isOwn) await this.#record('device-list-wrong');
    else await this.#record('contact-list-wrong', { user: from });
  }

  /** Tries messages again that were too new for an earlier version of this app. */
  async #readLater(): Promise<void> {
    for (const message of await this.#store.later()) {
      const { peer, payload } = message;
      try {
        await this.#openAndSave(peer, payload);
        await this.#store.forgetLater(message, true);
      } catch (error) {
        if (error instanceof UnknownVersionError) continue;
        this.#report(error);
        if (!PERMANENT_ERRORS.some((type) => error instanceof type)) return;
        await this.#store.forgetLater(message, false);
      }
      this.#changed(peer);
    }
  }

  /** Runs tasks that read and change sessions in order, never overlapping. */
  #oneAtATime<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#lastTask.then(task);
    this.#lastTask = result.catch(() => undefined);
    return result;
  }
}

interface Prepared {
  copies: { device: string; payload: Bytes | null }[];
  /** The number of the list that the copies were made for. Null in message format 3. */
  list: number | null;
  /** One of our own devices has no keys yet. */
  isWaiting: boolean;
}

/** The identity of the account, which other users know. On a linked device, its own is another. */
const identityOf = ({ identity, linkedTo }: Account): PublicIdentity => linkedTo ?? identity;

const referenceTo = ({ id, handshake }: Session): SessionReference =>
  handshake ? { type: 'handshake', handshake } : { type: 'session', sessionId: fromHex(id) };

/** Someone may have its private key by now, or the server offers one again that was replaced. */
const isOldPrekey = ({ keyId, createdAt }: SignedPrekey, lastId: number | undefined): boolean =>
  (lastId !== undefined && (createdAt === null || keyId < lastId)) ||
  (createdAt !== null && createdAt < Date.now() - MAX_PREKEY_AGE_MS);

const isRefusal = (error: unknown, code: string) =>
  error instanceof RefusedError && error.code === code;

/** Also if it came through another device of ours. */
function groupLogIn(content: Content): Extract<Content, { type: 'group-log' }> | undefined {
  if (content.type === 'group-log') return content;
  if (content.type !== 'own' || !('content' in content.own)) return undefined;
  return content.own.content.type === 'group-log' ? content.own.content : undefined;
}

/** The chat that an entry in the outbox belongs to. */
function chatOf({ peer, content }: OutboxEntry): string {
  return 'in' in content ? groupChat(content.in.group) : peer;
}

/** Throws if something does not fit into one message, with room for what comes with it. */
function checkLength(content: Content): void {
  if (contentSize(content) > MAX_CONTENT_BYTES) {
    throw new SendError('The message is too long');
  }
}

const keyOf = ({ secret, hash, size }: Omit<HistoryFile, 'token'>): AttachmentKey => ({
  secret: fromBase64(secret),
  hash: fromBase64(hash),
  size,
});

const damaged = (cause: unknown): never => {
  throw new FileError('damaged', { cause });
};

/** Why the server will not take a file, or null if trying again may help. */
function uploadProblem(error: unknown): Problem | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === 'quota_exceeded') return 'file_quota';
  // A server without space for files, or an older one that does not know them.
  return [404, 409, 413].includes(error.status) || error.code === 'server_full'
    ? 'file_refused'
    : null;
}

/** Why a message can never be sent, or null if trying again may help. */
function permanentProblem(error: unknown): Problem | null {
  if (error instanceof OldAppError) return 'old_app';
  if (error instanceof IdentityChangedError || error instanceof MemberKeysError) {
    return 'identity_changed';
  }
  if (error instanceof InvalidSignatureError || error instanceof InvalidPublicKeyError) {
    return 'invalid_keys';
  }
  if (!(error instanceof ApiError || error instanceof RefusedError)) return null;
  return error.code === 'unknown_user' || error.code === 'blocked' ? error.code : null;
}

async function createSignedPrekey(signingKey: CryptoKey, keyId: number): Promise<OwnPrekey> {
  const { publicKey, privateKey } = await generateEcdhKeyPair();
  const prekey = { keyId, createdAt: Date.now(), publicKey: await exportPublicKey(publicKey) };
  return { ...prekey, signature: await signPrekey(signingKey, prekey), privateKey };
}

async function generatePrekeys(count: number): Promise<NewPrekey[]> {
  return Promise.all(
    Array.from({ length: count }, async () => {
      const { publicKey, privateKey } = await generateEcdhKeyPair();
      return { publicKey: await exportPublicKey(publicKey), privateKey };
    }),
  );
}
