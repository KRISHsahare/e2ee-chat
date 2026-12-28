/** The page's side of pushes, with a browser and a client made up here. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ChatClient } from '../src/client/chat-client.ts';
import { DEFAULT_SETTINGS, type Settings } from '../src/client/schema.ts';
import { syncPushes, turnOffPushes, turnOnPushes } from '../src/push.ts';

const KEY = Buffer.alloc(65, 4).toString('base64url');
const OTHER_KEY = Buffer.alloc(65, 5).toString('base64url');
const DAY = 24 * 60 * 60_000;

let settings: Settings;
let pushKey: string | null;
let permission: NotificationPermission;
/** What the user says when asked. */
let decision: NotificationPermission;
let current: { endpoint: string; key: string } | null;
let made: number;
let canSubscribe: boolean;
/** The push service never answers. */
let isSilent: boolean;
/** What the server has. */
let saved: { address: string; kinds: readonly string[] } | null;
const closed = vi.fn();
const asked = vi.fn();

const subscription = () =>
  current && {
    endpoint: current.endpoint,
    options: { applicationServerKey: new Uint8Array(Buffer.from(current.key, 'base64url')).buffer },
    unsubscribe: () => {
      current = null;
      return Promise.resolve(true);
    },
  };
const client = {
  get pushKey() {
    return pushKey;
  },
  settings: () => Promise.resolve(settings),
  changeSettings: (change: Partial<Settings>) => {
    settings = { ...settings, ...change };
    return Promise.resolve();
  },
  savePush: (address: string, kinds: readonly string[]) => {
    saved = { address, kinds };
    return Promise.resolve();
  },
  deletePush: () => {
    saved = null;
    return Promise.resolve();
  },
} as unknown as ChatClient;

beforeEach(() => {
  settings = DEFAULT_SETTINGS;
  pushKey = KEY;
  permission = 'default';
  decision = 'granted';
  current = null;
  saved = null;
  made = 0;
  canSubscribe = true;
  isSilent = false;
  const registration = {
    getNotifications: () => Promise.resolve([{ close: closed }]),
    pushManager: {
      getSubscription: () => Promise.resolve(subscription()),
      subscribe: (options: PushSubscriptionOptionsInit) => {
        if (isSilent) return new Promise(() => undefined);
        if (!canSubscribe) return Promise.reject(new DOMException('No service', 'AbortError'));
        expect(options.userVisibleOnly).toBe(true);
        made += 1;
        const key = options.applicationServerKey as string;
        current = { endpoint: `https://push.example/${String(made)}`, key };
        return Promise.resolve(subscription());
      },
    },
  };
  vi.stubGlobal('window', { PushManager: {}, Notification: {} });
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: () => Promise.resolve(registration),
      ready: Promise.resolve(registration),
    },
  });
  vi.stubGlobal('Notification', {
    get permission() {
      return permission;
    },
    requestPermission: () => {
      asked();
      permission = decision;
      return Promise.resolve(permission);
    },
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  closed.mockClear();
  asked.mockClear();
});

it('never asks or subscribes by itself', async () => {
  permission = 'granted'; // Perhaps for the notices of the open app.
  await syncPushes(client);
  expect([made, asked.mock.calls.length, saved]).toEqual([0, 0, null]);
});

it('subscribes after the user said yes twice: here and to the browser', async () => {
  expect(await turnOnPushes(client)).toBe(true);
  expect(asked).toHaveBeenCalledTimes(1);
  expect(saved?.address).toBe('https://push.example/1');
  expect(saved?.kinds).toEqual(['message', 'group', 'contact', 'call', 'security']);
  expect(settings.pushSince).toBeGreaterThan(0);
});

it.each(['denied', 'default'] as const)('does nothing if the answer is "%s"', async (answer) => {
  decision = answer;
  expect(await turnOnPushes(client)).toBe(false);
  expect([made, saved, settings.pushSince]).toEqual([0, null, 0]);
});

it('stays off if the browser cannot reach its push service', async () => {
  canSubscribe = false;
  await expect(turnOnPushes(client)).rejects.toThrow('No service');
  expect([saved, settings.pushSince]).toEqual([null, 0]);
});

it('gives up if the push service never answers, and can be tried again', async () => {
  vi.useFakeTimers();
  isSilent = true;
  const attempt = expect(turnOnPushes(client)).rejects.toThrow('did not answer');
  await vi.advanceTimersByTimeAsync(60_000);
  await attempt;
  vi.useRealTimers();
  expect(settings.pushSince).toBe(0);
  isSilent = false;
  expect(await turnOnPushes(client)).toBe(true);
});

it('ends everything when turned off, also without a connection', async () => {
  await turnOnPushes(client);
  vi.spyOn(client, 'deletePush').mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await turnOffPushes(client);
  expect([current, settings.pushSince]).toEqual([null, 0]);
  await turnOnPushes(client);
  await turnOffPushes(client);
  expect([current, saved, settings.pushSince]).toEqual([null, null, 0]);
});

it('ends everything when the browser took the permission back', async () => {
  await turnOnPushes(client);
  permission = 'denied';
  await syncPushes(client);
  expect([current, saved, settings.pushSince]).toEqual([null, null, 0]);
});

it('ends everything when the server has no pushes any more', async () => {
  await turnOnPushes(client);
  pushKey = null;
  await syncPushes(client);
  expect([current, saved, settings.pushSince]).toEqual([null, null, 0]);
});

it('says it again to the server with each connection, and closes the old notification', async () => {
  await turnOnPushes(client);
  saved = null;
  settings = { ...settings, notifiesMessages: false };
  await syncPushes(client);
  expect(saved).toEqual({
    address: 'https://push.example/1',
    kinds: ['group', 'contact', 'call', 'security'],
  });
  expect(closed).toHaveBeenCalled();
});

it.each([
  ['after 30 days', () => (settings = { ...settings, pushSince: Date.now() - 31 * DAY })],
  ['for a new key of the server', () => (pushKey = OTHER_KEY)],
  ['if the browser dropped the old one', () => (current = null)],
])('gets another address %s', async (_name, change) => {
  await turnOnPushes(client);
  change();
  await syncPushes(client);
  expect(saved?.address).toBe('https://push.example/2');
  expect(Date.now() - settings.pushSince).toBeLessThan(DAY);
  await syncPushes(client);
  expect(made).toBe(2);
});

it('keeps the wish if a new address fails, and tries again next time', async () => {
  await turnOnPushes(client);
  current = null;
  canSubscribe = false;
  await syncPushes(client);
  expect(settings.pushSince).toBeGreaterThan(0);
  canSubscribe = true;
  await syncPushes(client);
  expect(saved?.address).toBe('https://push.example/2');
});
