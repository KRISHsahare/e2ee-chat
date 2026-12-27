/**
 * Pushes from the message of one user to the notification of another. The browser's push service is
 * the only part that is made up: test browsers have none, and nothing here may contact a real one.
 * So the page gets a made-up address, and the test delivers the push itself.
 */
import { readFileSync } from 'node:fs';
import { type BrowserContext, type Page, expect, test } from '@playwright/test';
import { PUSH_ENV } from '../playwright.config.ts';
import {
  befriend,
  check,
  isChrome,
  message,
  openChat,
  send,
  setPassphrase,
  signUp,
  unlock,
} from './helpers.ts';

const BASE = `http://localhost:${PUSH_ENV.SERVER_PORT}`;
const NOTICE = 'There may be something new. Open AEGIS to look.';
const SWITCH = 'Also tell me when AEGIS is closed';

const sentTo = (address: string) =>
  readFileSync(PUSH_ENV.PUSHES_PATH, 'utf8')
    .split('\n')
    .filter((line) => line === address);

/** Its address is kept in the browser, like the real one. */
async function addPushService(context: BrowserContext, name: string): Promise<string> {
  const address = `https://fcm.googleapis.com/fcm/send/${name}`;
  await context.addInitScript((endpoint) => {
    const STORE = 'test:push';
    const read = () => {
      const key = localStorage.getItem(STORE);
      if (key === null) return null;
      const bytes = Uint8Array.from(atob(key.replaceAll('-', '+').replaceAll('_', '/')), (char) =>
        char.charCodeAt(0),
      );
      return {
        endpoint,
        options: { applicationServerKey: bytes.buffer },
        unsubscribe: () => {
          localStorage.removeItem(STORE);
          return Promise.resolve(true);
        },
      } as unknown as PushSubscription;
    };
    PushManager.prototype.getSubscription = () => Promise.resolve(read());
    PushManager.prototype.subscribe = (options) => {
      localStorage.setItem(STORE, options?.applicationServerKey as string);
      return Promise.resolve(read() as PushSubscription);
    };
  }, address);
  return address;
}

const openPreferences = async (page: Page) => {
  await page.goto('/#settings-preferences');
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
};

/** Hands a push to the worker, with content that this server would never send. */
async function deliver(page: Page, data: string): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const found = new Promise<string>((resolve) => {
    session.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const own = registrations.find(({ scopeURL }) => scopeURL === `${BASE}/`);
      if (own) resolve(own.registrationId);
    });
  });
  await session.send('ServiceWorker.enable');
  await session.send('ServiceWorker.deliverPushMessage', {
    origin: BASE,
    registrationId: await found,
    data,
  });
}

/**
 * Writes down every notification that the worker shows. Chrome's own list is no use here, because on
 * Windows it loses some of them after a moment.
 */
async function watchNotifications(context: BrowserContext): Promise<() => Promise<unknown>> {
  const [worker] = context.serviceWorkers();
  if (!worker) throw new Error('There is no worker');
  await worker.evaluate(() => {
    const scope = globalThis as unknown as {
      registration: ServiceWorkerRegistration;
      shown: unknown[];
    };
    const show = scope.registration.showNotification.bind(scope.registration);
    scope.shown = [];
    scope.registration.showNotification = async (title, options) => {
      await show(title, options);
      scope.shown.push([title, options?.body, options?.tag]);
    };
  });
  return () => worker.evaluate(() => (globalThis as unknown as { shown: unknown[] }).shown);
}

test('is not offered where the server has no pushes', async ({ browser }) => {
  const page = await signUp(browser, 'nopush');
  await openPreferences(page);
  await expect(
    page.getByText('This server does not send notifications to a closed app'),
  ).toBeVisible();
  await expect(page.getByLabel(SWITCH)).toHaveCount(0);
  await page.goto('/#settings-privacy');
  await expect(page.getByText('so that it can wake a closed app')).toHaveCount(0);
});

test.describe('on a server with pushes', () => {
  test.skip(!isChrome, 'Only Chrome lets a test hand a push to the worker');
  test.use({ baseURL: BASE });

  test('wakes a closed app, says nothing, and the app gets the message itself', async ({
    browser,
  }) => {
    const alice = await signUp(browser, 'alicepush', { baseURL: BASE });
    const bob = await signUp(browser, 'bobpush', { baseURL: BASE });
    await befriend(alice, bob, ['alicepush', 'bobpush']);
    const context = bob.context();
    const address = await addPushService(context, 'bobpush');
    await context.grantPermissions(['notifications'], { origin: BASE });
    await bob.reload();
    await openPreferences(bob);

    // Off until the user wants it, although the browser would allow it.
    await expect(bob.getByLabel(SWITCH)).not.toBeChecked();
    await expect(bob.getByLabel('Calls', { exact: true })).toHaveCount(0);
    await bob.getByLabel(SWITCH).click();
    await expect(bob.getByLabel(SWITCH)).toBeChecked();
    await expect(bob.getByLabel('Calls', { exact: true })).toBeChecked();
    await check(bob, 'preferences with pushes');

    await send(alice, 'while you look');
    await expect(message(alice, 'while you look')).toContainText('Delivered');
    expect(sentTo(address)).toEqual([]);

    // The page in the Lab has no connection, so the app counts as closed.
    await bob.goto('/lab.html');
    await send(alice, 'top secret');
    await expect.poll(() => sentTo(address)).toHaveLength(1);
    await send(alice, 'and another one');
    await expect(message(alice, 'and another one')).toContainText('Sent');
    expect(sentTo(address)).toHaveLength(1);

    const shown = await watchNotifications(context);
    // One tag, so that each takes the place of the one before.
    const notice = ['AEGIS', NOTICE, 'e2ee-chat:push'];
    await deliver(bob, 'alicepush: top secret');
    await expect.poll(shown).toEqual([notice]);
    // Broken or empty makes no difference.
    await deliver(bob, '{"title":"alicepush"');
    await expect.poll(shown).toEqual([notice, notice]);
    await deliver(bob, '');
    await expect.poll(shown).toEqual([notice, notice, notice]);
    // The push has changed nothing for the sender.
    await expect(message(alice, 'top secret')).toContainText('Sent');

    await bob.goto('/#/alicepush');
    await expect(message(bob, 'top secret')).toBeVisible();
    await expect(message(alice, 'top secret')).toContainText(/Delivered|Read/);

    // A kind that is switched off.
    await openPreferences(bob);
    const saved = bob.waitForResponse((response) => response.url().endsWith('/api/push'));
    await bob.getByLabel('Direct messages').click();
    expect((await saved).status()).toBe(204);
    await bob.goto('/lab.html');
    await send(alice, 'not so important');
    await expect(message(alice, 'not so important')).toContainText('Sent');
    expect(sentTo(address)).toHaveLength(1);
  });

  test('stays off if the user says no to the browser', async ({ browser }) => {
    const page = await signUp(browser, 'refuser', { baseURL: BASE });
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    await openPreferences(page);
    // A test browser answers for the user, with no.
    await page.getByLabel(SWITCH).click();
    await expect(page.getByText('Your browser blocks this')).toBeVisible();
    await expect(page.getByLabel(SWITCH)).not.toBeChecked();
    await check(page, 'preferences with refused pushes');
    expect(requests.filter((url) => url.includes('/api/push'))).toEqual([]);
  });

  test('turns itself off when the permission is taken back', async ({ browser }) => {
    const page = await signUp(browser, 'revoker', { baseURL: BASE });
    await addPushService(page.context(), 'revoker');
    await page.context().grantPermissions(['notifications'], { origin: BASE });
    await page.reload();
    await openPreferences(page);
    await page.getByLabel(SWITCH).click();
    await expect(page.getByLabel(SWITCH)).toBeChecked();

    await page.context().clearPermissions();
    const ended = page.waitForRequest(
      (request) => request.method() === 'DELETE' && request.url().endsWith('/api/push'),
    );
    await page.reload();
    await ended;
    await expect(page.getByLabel(SWITCH)).not.toBeChecked();
  });

  test('sends nothing to a locked app, and goes on after unlocking', async ({ browser }) => {
    const alice = await signUp(browser, 'alicelock', { baseURL: BASE });
    const bob = await signUp(browser, 'boblock', { baseURL: BASE });
    await befriend(alice, bob, ['alicelock', 'boblock']);
    const address = await addPushService(bob.context(), 'boblock');
    await bob.context().grantPermissions(['notifications'], { origin: BASE });
    await bob.reload();
    await openPreferences(bob);
    await bob.getByLabel(SWITCH).click();
    await expect(bob.getByLabel(SWITCH)).toBeChecked();
    await bob.getByRole('link', { name: 'Security', exact: true }).click();
    await bob.getByRole('button', { name: 'Set a passphrase' }).click();
    await setPassphrase(bob);
    await bob.getByRole('button', { name: 'Lock now' }).click();
    await expect(bob.getByLabel('Passphrase')).toBeVisible();

    await send(alice, 'are you there?');
    await expect(message(alice, 'are you there?')).toContainText('Sent');
    expect(sentTo(address)).toEqual([]);

    const back = bob.waitForResponse((response) => response.url().endsWith('/api/push'));
    await unlock(bob);
    expect((await back).status()).toBe(204);
    await bob.goto('/lab.html');
    await openChat(alice, 'boblock');
    await send(alice, 'and now?');
    await expect.poll(() => sentTo(address)).toHaveLength(1);
  });
});
