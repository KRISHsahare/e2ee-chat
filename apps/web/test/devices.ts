/** Several devices of one account, in one process. Each has its own storage, like another browser. */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect } from 'vitest';
import type { ChatClient } from '../src/client/chat-client.ts';
import type { Account } from '../src/client/key-store.ts';
import {
  type FirstDeviceLinking,
  NewDeviceLinking,
  type NewDeviceOptions,
} from '../src/client/linking.ts';
import {
  type Network,
  type TestUser,
  connect,
  eventually,
  online,
  open,
  readStore,
} from './network.ts';

/** The storage of the first devices. Each new device has its own, like another browser. */
const homeStorage = globalThis.indexedDB;
export const linkings: { close: () => void }[] = [];
afterEach(() => {
  for (const linking of linkings.splice(0)) linking.close();
  globalThis.indexedDB = homeStorage;
});

/** Runs with the storage of another browser. Only opening a database looks at it. */
export async function within<T>(storage: IDBFactory, task: () => Promise<T>): Promise<T> {
  globalThis.indexedDB = storage;
  try {
    return await task();
  } finally {
    globalThis.indexedDB = homeStorage;
  }
}

export class Browser {
  readonly storage = new IDBFactory();
  network: Network = (send) => send;
  user: TestUser | undefined;
  options!: NewDeviceOptions;

  static async start(name = 'alice'): Promise<Browser> {
    const browser = new Browser();
    await browser.load(name);
    return browser;
  }

  /** Opens the app, also again after the page was closed. */
  async load(name = 'alice'): Promise<void> {
    await this.user?.client.close();
    const user = await within(this.storage, () => open(name, (send) => this.network(send)));
    this.user = user;
    this.options = {
      api: user.api,
      host: async (username, keys) => {
        expect(username).toBe(name);
        return user.client.prepareLink(keys);
      },
      pollMs: 10,
    };
  }

  get client(): ChatClient {
    if (!this.user) throw new Error('Not loaded');
    return this.user.client;
  }

  enter(code: string): NewDeviceLinking {
    const linking = NewDeviceLinking.start(this.options, code);
    linkings.push(linking);
    return linking;
  }

  resume(name = 'alice'): NewDeviceLinking {
    const linking = NewDeviceLinking.resume(this.options, name);
    linkings.push(linking);
    return linking;
  }

  account = async () =>
    (await within(this.storage, () => readStore('alice', 'account')))[0] as Account;
}

type StepOf<L extends { step: () => unknown }, N> = Extract<ReturnType<L['step']>, { name: N }>;

export async function reach<L extends NewDeviceLinking | FirstDeviceLinking, N extends string>(
  linking: L,
  name: N,
): Promise<StepOf<L, N>> {
  await eventually(() => {
    expect(linking.step().name).toBe(name);
  });
  return linking.step() as StepOf<L, N>;
}

export async function showCode(user: TestUser) {
  const first = await user.client.startLinking(process.env['TEST_PASSPHRASE']);
  linkings.push(first);
  return { first, code: (await reach(first, 'code')).code };
}

/** Up to the moment when the user compares the numbers. */
export async function meet(user: TestUser, browser: Browser) {
  const { first, code } = await showCode(user);
  const second = browser.enter(code);
  const { number, username } = await reach(second, 'number');
  await reach(first, 'compare');
  return { first, second, code, number, username };
}

/** The whole way. */
export async function link(user: TestUser, browser: Browser, withChats = false) {
  const met = await meet(user, browser);
  expect(await met.first.approve(met.number, withChats)).toBe(true);
  await reach(met.first, 'linked');
  await reach(met.second, 'linked');
  return met;
}

/** Opens the app again after the page was closed. */
export async function reload(browser: Browser): Promise<TestUser> {
  await browser.load(browser.user?.name);
  return connect(browser.user as TestUser);
}

/** Links one more device to an account, and starts it. */
export async function addDevice(
  user: TestUser,
  withChats = false,
): Promise<{ user: TestUser; browser: Browser }> {
  const browser = await Browser.start(user.name);
  await link(user, browser, withChats);
  return { user: await connect(browser.user as TestUser), browser };
}

/** An account with two devices, both online. */
export async function onTwoDevices(name: string) {
  const first = await online(name);
  const { user: second, browser } = await addDevice(first);
  return { first, second, browser };
}
