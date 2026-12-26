/**
 * The devices of this account. The first device signs a new list for every change, and all of them
 * check each list by themselves. The server only passes lists on, so it is not believed.
 */
import {
  type Bytes,
  type DeviceList,
  type ListOwner,
  type ListedDevice,
  type PublicIdentity,
  type SignedDeviceList,
  type SignedIdentity,
  accountInList,
  checkRecovery,
  deviceIdOf,
  deviceListHash,
  openDeviceList,
  proveDevice,
  signDeviceList,
} from '@e2ee-chat/crypto';
import type { Api } from './api.ts';
import { equalBytes, toBase64 } from './encoding.ts';
import { ApiError } from './errors.ts';
import type { KeyStore, SecurityEventKind } from './key-store.ts';
import { checkIdentity } from './records.ts';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** The first device signs its list again after this time, even if nothing has changed. */
const RENEW_LIST_MS = 7 * DAY_MS;
/** So a list this old should have been replaced. */
const ASK_FOR_NEWER_MS = 8 * DAY_MS;
const ASK_AGAIN_MS = HOUR_MS;
/** Contacts without a list may get one when their app is updated. */
const ASK_FOR_FIRST_MS = 5 * 60_000;
/** After this, only the first device of a contact gets messages. */
const MAX_LIST_AGE_MS = 45 * DAY_MS;

export interface OwnDevice {
  id: string;
  isFirst: boolean;
  isCurrent: boolean;
  /** Null for the first device, if nothing was ever linked. */
  addedAt: number | null;
  /** The next two come from the server. "Ready" means that it has logged in and uploaded its keys. */
  isReady: boolean;
  isConnected: boolean;
}

export interface OwnDevices {
  /** Whether this device may add and remove others, and the server allows more than one. */
  canManage: boolean;
  hasRoom: boolean;
  devices: OwnDevice[];
}

export class Devices {
  readonly #username: string;
  readonly #api: Api;
  readonly #store: KeyStore;
  readonly #record: (kind: SecurityEventKind, details?: { count?: number }) => Promise<void>;
  /** One change at a time, because each list builds on the one before. */
  #lastChange: Promise<unknown> = Promise.resolve();

  constructor(
    username: string,
    api: Api,
    store: KeyStore,
    record: (kind: SecurityEventKind, details?: { count?: number }) => Promise<void>,
  ) {
    this.#username = username;
    this.#api = api;
    this.#store = store;
    this.#record = record;
  }

  /** What the user sees: only devices in the signed list, with their state from the server. */
  async overview(): Promise<OwnDevices> {
    const [{ limit, devices: states }, { account, ownId, isFirst }] = await Promise.all([
      this.#api.devices(),
      this.#own(),
    ]);
    const list = account.deviceList && (await openList(this.#owner(account), account.deviceList));
    const accountId = await deviceIdOf(this.#owner(account).identity);
    const listed = list?.devices ?? [{ id: accountId, addedAt: null }];
    return {
      canManage: isFirst && limit > 1,
      hasRoom: listed.length < limit,
      devices: listed.map(({ id, addedAt }) => {
        const state = states.find((one) => one.id === id);
        return {
          id,
          addedAt,
          isFirst: id === accountId,
          isCurrent: id === ownId,
          isReady: state?.isReady ?? false,
          isConnected: state?.isConnected ?? false,
        };
      }),
    };
  }

  /** The IDs in the newest list that we have checked. */
  async knownIds(): Promise<Set<string>> {
    const { account } = await this.#own();
    if (!account.deviceList) return new Set();
    const { devices } = await openList(this.#owner(account), account.deviceList);
    return new Set(devices.map(({ id }) => id));
  }

  /**
   * Compares our list with the one on the server. Only the first device makes lists, so there an
   * older one is repaired, and a newer one is an alarm. The others take a newer one after checking it.
   */
  async sync(): Promise<void> {
    await this.#change(async () => {
      const { account, isFirst } = await this.#own();
      const owner = this.#owner(account);
      const offered = await fetchList(this.#api, this.#username);
      if (!offered) {
        if (account.deviceList && !isFirst) await this.#record('device-list-wrong');
        else if (account.deviceList) await this.#api.putDeviceList(account.deviceList);
        return;
      }
      const { verdict, list, known } = await compareLists(owner, account.deviceList, offered);
      if (verdict === 'wrong' || !list) {
        await this.#record('device-list-wrong');
        return;
      }
      if (isFirst) {
        // After a server went back to a backup. We have the newest one, so this mends it.
        if (verdict === 'older' && account.deviceList) {
          await this.#api.putDeviceList(account.deviceList);
        } else if (verdict === 'newer') await this.#record('device-list-wrong');
        // So that contacts and devices notice if someone holds newer ones back.
        else if (Math.abs(Date.now() - list.at) > RENEW_LIST_MS) await this.#replace({});
        return;
      }
      if (verdict === 'older') await this.#record('device-list-wrong');
      if (verdict !== 'newer') return;
      await this.#store.saveDeviceList(offered);
      const before = known?.devices ?? [];
      const isIn = (devices: typeof before) => (one: { id: string }) =>
        devices.some(({ id }) => id === one.id);
      const added = list.devices.filter((one) => !isIn(before)(one)).length;
      const removed = before.filter((one) => !isIn(list.devices)(one)).length;
      if (added > 0) await this.#record('device-added', { count: added });
      if (removed > 0) await this.#record('device-removed', { count: removed });
    });
  }

  /**
   * Signs the first list, with only this device. Contacts can then use message format 4, which a
   * device linked later needs. Not on servers that allow only one device.
   */
  async begin(): Promise<void> {
    const { account, isFirst } = await this.#own();
    if (!isFirst || account.deviceList || !(await this.#api.isLinkingOn())) return;
    await this.#change(() => this.#replace({}));
  }

  /** Our devices without this one, and the newest list as others know it. */
  async others(): Promise<KnownDevices | undefined> {
    const { account, ownId } = await this.#own();
    if (!account.deviceList) return undefined;
    const known = await describeList(this.#owner(account), account.deviceList);
    return { ...known, devices: known.devices.filter(({ id }) => id !== ownId) };
  }

  /** Announces the key that can move this account to a new first device. */
  async setRecovery(recovery: Bytes): Promise<void> {
    await this.#change(() => this.#replace({ recovery }));
  }

  /** Signs a list with one more device and gives it to the server. Repeating it is safe. */
  async add(device: Omit<ListedDevice, 'addedAt'>): Promise<SignedDeviceList> {
    const id = await deviceIdOf(device.identity);
    const { limit } = await this.#api.devices();
    return this.#change(() =>
      this.#replace({
        devices: (devices) => {
          if (devices.some((one) => one.id === id)) return devices;
          // Checked before signing, so that no list is made that the server would refuse.
          if (devices.length >= limit) throw new ApiError(409, 'too_many_devices');
          return [...devices, { ...device, addedAt: Date.now() }];
        },
      }),
    );
  }

  /** The same without one. The server ends its logins at once. */
  async remove(id: string): Promise<void> {
    await this.#change(() =>
      this.#replace({ devices: (devices) => devices.filter((device) => device.id !== id) }),
    );
  }

  /**
   * The new list is saved here before it is sent. So if the answer is lost, the next attempt sends
   * the same one again, and no number is ever signed twice.
   */
  async #replace({
    devices: change,
    recovery,
  }: {
    devices?: (devices: PossibleDevice[]) => PossibleDevice[];
    recovery?: Bytes;
  }): Promise<SignedDeviceList> {
    const { account, isFirst } = await this.#own();
    if (!isFirst) throw new Error('Only the first device changes the list');
    const owner = this.#owner(account);
    const { deviceList: previous = null, signingPrivateKey, identity } = account;
    const before = previous && (await openList(owner, previous));
    const current: PossibleDevice[] = before?.devices ?? [
      {
        identity,
        proof: await proveDevice(signingPrivateKey, this.#username, identity.signingKey),
        addedAt: Date.now(),
      },
    ];
    const devices = change ? change(current) : current;
    if (previous && change && devices.length === current.length) {
      await this.#api.putDeviceList(previous);
      return previous;
    }
    const next = await signDeviceList(signingPrivateKey, owner, {
      number: (before?.number ?? 0) + 1,
      previous,
      at: Date.now(),
      recovery: recovery ?? before?.recovery ?? null,
      devices,
    });
    await this.#store.saveDeviceList(next);
    await this.#api.putDeviceList(next);
    return next;
  }

  async #own() {
    const account = await this.#store.account();
    if (!account) throw new Error('There is no account on this device');
    return {
      account,
      ownId: await deviceIdOf(account.identity),
      isFirst: account.linkedTo === undefined,
    };
  }

  /** The account has the identity of its first device. */
  #owner({ identity, linkedTo }: { identity: SignedIdentity; linkedTo?: SignedIdentity }) {
    return { username: this.#username, identity: linkedTo ?? identity };
  }

  #change<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#lastChange.then(task);
    this.#lastChange = run.catch(() => undefined);
    return run;
  }
}

type PossibleDevice = ListedDevice & { id?: string };

export interface KnownDevices {
  /** The identity of the account. */
  identity: PublicIdentity;
  /** The one whose keys are the identity of the account. */
  firstId: string;
  number: number;
  /** Of the list, in base64. */
  hash: string;
  devices: { id: string; identity: SignedIdentity }[];
}

/** The devices of our contacts, which their first device signs in the same way. */
export class ContactDevices {
  readonly #api: Api;
  readonly #store: KeyStore;
  readonly #record: (
    kind: SecurityEventKind,
    details: { user: string; count?: number },
  ) => Promise<void>;
  readonly #lastAsked = new Map<string, number>();

  constructor(
    api: Api,
    store: KeyStore,
    record: (kind: SecurityEventKind, details: { user: string; count?: number }) => Promise<void>,
  ) {
    this.#api = api;
    this.#store = store;
    this.#record = record;
  }

  /**
   * The devices that get messages, or undefined if this contact never had a list. Then their app may
   * know only message format 3. Asks the server now and then, and every time with "isWanted".
   * Throws IdentityChangedError if a valid list belongs to other keys.
   */
  async of(username: string, isWanted = false): Promise<KnownDevices | undefined> {
    const contact = await this.#store.contact(username);
    const signed = contact?.deviceList;
    const owner = contact && { username, identity: contact.identity };
    const known = signed && owner && (await openList(owner, signed));
    const isOld = known !== undefined && Date.now() - known.at > ASK_FOR_NEWER_MS;
    const wait = known ? ASK_AGAIN_MS : ASK_FOR_FIRST_MS;
    const isTime = Date.now() - (this.#lastAsked.get(username) ?? 0) > wait;
    if (isWanted || ((!known || isOld) && isTime)) {
      await this.#refresh(username, owner, signed);
      this.#lastAsked.set(username, Date.now());
    }
    const now = await this.#store.contact(username);
    if (!now?.deviceList) return undefined;
    const devices = await describeList({ username, identity: now.identity }, now.deviceList);
    if (Date.now() - devices.at <= MAX_LIST_AGE_MS) return devices;
    // Nobody has confirmed the linked ones for too long. The first device is the account itself.
    return { ...devices, devices: devices.devices.filter(({ id }) => id === devices.firstId) };
  }

  /**
   * Whether new keys were signed with a recovery key that this contact had announced before. That
   * says how it happened, not who did it: whoever has the file and the code can do the same.
   */
  async wasAnnounced(username: string, newIdentity: PublicIdentity): Promise<boolean> {
    const contact = await this.#store.contact(username);
    if (!contact?.deviceList) return false;
    const owner = { username, identity: contact.identity };
    try {
      const { list, proof } = await this.#api.recoveryOf(username);
      const [known, last] = [
        await openList(owner, contact.deviceList),
        await openList(owner, list),
      ];
      // An older list may have announced a key that was replaced since.
      if (!last.recovery || last.number < known.number) return false;
      const lastList = await deviceListHash(list.body);
      await checkRecovery(last.recovery, { username, identity: newIdentity, lastList }, proof);
      return true;
    } catch {
      return false; // Then it is shown as any other change.
    }
  }

  /** What we know, without asking anyone, also if it is old. */
  async known(username: string): Promise<KnownDevices | undefined> {
    const contact = await this.#store.contact(username);
    if (!contact?.deviceList) return undefined;
    return describeList({ username, identity: contact.identity }, contact.deviceList);
  }

  async #refresh(
    username: string,
    owner: ListOwner | undefined,
    signed: SignedDeviceList | undefined,
  ): Promise<void> {
    const offered = await fetchList(this.#api, username);
    if (!offered) {
      // Whoever had a list always has one.
      if (signed) await this.#record('contact-list-wrong', { user: username });
      // Or it is a new account with the same name. Then the user has to hear about the new keys.
      if (owner && signed) {
        checkIdentity(username, owner.identity, (await this.#api.fetchBundle(username)).identity);
      }
      return;
    }
    let identity: PublicIdentity;
    try {
      identity = accountInList(offered);
      await openList({ username, identity }, offered);
    } catch {
      await this.#record('contact-list-wrong', { user: username });
      return;
    }
    // Before anything else, because a valid list for other keys means that the keys have changed.
    checkIdentity(username, owner?.identity, identity);
    const { verdict, list } = await compareLists({ username, identity }, signed, offered);
    if (verdict === 'wrong' || verdict === 'older') {
      await this.#record('contact-list-wrong', { user: username });
    }
    if (verdict !== 'newer' || !list) return;
    const ids = list.devices.map(({ id }) => id);
    const { added, removed } = await this.#store.saveContactList(username, identity, offered, ids);
    if (added > 0) await this.#record('contact-device-added', { user: username, count: added });
    if (removed > 0)
      await this.#record('contact-device-removed', { user: username, count: removed });
  }
}

async function fetchList(api: Api, username: string): Promise<SignedDeviceList | undefined> {
  try {
    return await api.deviceList(username);
  } catch (error) {
    if (error instanceof ApiError && error.code === 'unknown_list') return undefined;
    throw error;
  }
}

/** What a list from the server is, compared with the newest one that we have checked. */
async function compareLists(
  owner: ListOwner,
  signed: SignedDeviceList | undefined,
  offered: SignedDeviceList,
): Promise<{
  verdict: 'same' | 'older' | 'newer' | 'wrong';
  list?: DeviceList;
  known?: DeviceList | undefined;
}> {
  const known = signed && (await openList(owner, signed));
  let list: DeviceList;
  try {
    list = await openList(owner, offered);
  } catch {
    // Whatever is wrong with it, the server should not have it.
    return { verdict: 'wrong', known };
  }
  if (!known) return { verdict: 'newer', list };
  // Each number is signed only once.
  if (list.number === known.number) {
    return { verdict: offered.body === signed.body ? 'same' : 'wrong', list, known };
  }
  if (list.number < known.number) return { verdict: 'older', list, known };
  // It has to name the one we know, if it comes directly after it. Numbers may be skipped.
  const isNext = list.number === known.number + 1;
  const names = list.previous && equalBytes(list.previous, await deviceListHash(signed.body));
  return { verdict: isNext && !names ? 'wrong' : 'newer', list, known };
}

async function describeList(
  owner: ListOwner,
  signed: SignedDeviceList,
): Promise<KnownDevices & { at: number }> {
  const { number, at, devices } = await openList(owner, signed);
  return {
    identity: owner.identity,
    firstId: await deviceIdOf(owner.identity),
    number,
    at,
    hash: toBase64(await deviceListHash(signed.body)),
    devices,
  };
}

/** Lists that were checked already. They are needed for every message. */
const checked = new Map<string, DeviceList>();
const MAX_CHECKED = 500;

async function openList(owner: ListOwner, signed: SignedDeviceList): Promise<DeviceList> {
  const { identityKey, signingKey } = owner.identity;
  const parts = [identityKey, signingKey, signed.signature].map(toBase64);
  const key = [owner.username, ...parts, signed.body].join('\n');
  const known = checked.get(key);
  if (known) return known;
  const list = await openDeviceList(owner, signed);
  if (checked.size >= MAX_CHECKED) checked.clear();
  checked.set(key, list);
  return list;
}
