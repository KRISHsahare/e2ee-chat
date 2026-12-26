/** Linking a new browser, on a server where that is switched on. The default server has it off. */
import { type Page, expect, test } from '@playwright/test';
import { LINKING_ENV } from '../playwright.config.ts';
import {
  PASSPHRASE,
  PHONE,
  befriend,
  check,
  enterCode,
  message,
  newBrowser,
  openLinkForm,
  readNumber,
  send,
  setPassphrase,
  showCode,
  signUp,
} from './helpers.ts';

const LINKING_SERVER = `http://localhost:${LINKING_ENV.SERVER_PORT}`;
test.use({ baseURL: LINKING_SERVER, actionTimeout: 10_000 });
test.setTimeout(60_000);
test.afterEach(async ({ browser }) => {
  await Promise.all(browser.contexts().map((context) => context.close()));
});

const dialogTitle = (page: Page, name: string) => page.getByRole('dialog', { name });

test('a new browser is linked with a code and a number, and survives a reload', async ({
  browser,
}) => {
  const first = await signUp(browser, 'link_ann');
  const code = await showCode(first);
  await check(first, 'the code');
  const second = await newBrowser(browser, PHONE);
  await openLinkForm(second);
  await check(second, 'entering the code');
  await second.getByLabel('Linking code').fill(code.toLowerCase().replaceAll('-', ' '));
  await second.getByRole('button', { name: 'Continue' }).click();
  const number = await readNumber(second);
  await expect(second.getByText('link_ann')).toBeVisible();
  await check(second, 'the number');

  await expect(dialogTitle(first, 'Compare the numbers')).toBeVisible();
  await check(first, 'comparing');
  await first.getByLabel('Number on the new device').fill('1234');
  await first.getByRole('button', { name: 'Link this device' }).click();
  await expect(first.getByText('That is not the whole number')).toBeVisible();
  // The keyboard is enough.
  await first.getByLabel('Number on the new device').fill(number);
  await first.keyboard.press('Enter');
  await expect(dialogTitle(first, 'The device is linked')).toBeVisible();
  await check(first, 'linked');
  await first.getByRole('button', { name: 'Done' }).click();
  const devices = first.getByRole('region', { name: 'Devices' });
  await expect(devices.getByRole('listitem')).toHaveCount(2);
  await check(first, 'the devices');

  await expect(second.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
  await second.getByRole('link', { name: 'Security', exact: true }).click();
  const own = second
    .getByRole('region', { name: 'Devices' })
    .getByRole('listitem')
    .filter({ hasText: 'This browser' });
  await expect(own).toBeVisible();
  await check(second, 'the linked browser');
  await second.reload();
  await expect(own).toContainText('Connected now', { timeout: 15_000 });

  // No false alarm, and both show the same ID.
  await expect(
    first.getByRole('region', { name: 'Logins' }).getByText('Linked device'),
  ).toBeVisible();
  await expect(first.getByText('other login')).toBeHidden();
  const linked = await devices.getByRole('listitem').nth(1).innerText();
  expect(/ID (\S+ \S+)\./.exec(await own.innerText())?.[1]).toBe(
    /ID (\S+ \S+)\./.exec(linked)?.[1],
  );
});

test('a used, a wrong and a cancelled code link nothing', async ({ browser }) => {
  const first = await signUp(browser, 'link_bea');
  const code = await showCode(first);
  const second = await newBrowser(browser);
  await enterCode(second, 'not a code');
  await expect(second.getByText('That is not a linking code')).toBeVisible();
  await check(second, 'a wrong code');
  await second.getByRole('button', { name: 'Back to the start' }).click();
  await enterCode(second, code);
  await readNumber(second);

  const third = await newBrowser(browser);
  await enterCode(third, code);
  await expect(third.getByText('Another device has used this code already')).toBeVisible();

  // Escape cancels, and the other browser hears of it.
  await expect(dialogTitle(first, 'Compare the numbers')).toBeVisible();
  await first.keyboard.press('Escape');
  await expect(second.getByRole('heading', { name: 'This browser was not linked' })).toBeVisible();
  await expect(first.getByRole('region', { name: 'Devices' }).getByRole('listitem')).toHaveCount(1);
  // Nothing is left behind, so the browser can still get an account of its own.
  await second.reload();
  await expect(second.getByLabel('Choose a username')).toBeVisible();
});

test('three wrong numbers end it, and the event is written down', async ({ browser }) => {
  const first = await signUp(browser, 'link_cat');
  const second = await newBrowser(browser);
  await enterCode(second, await showCode(first));
  const digits = (await readNumber(second)).replaceAll(/\D/g, '');
  const wrong = digits.slice(0, -1) + String((Number(digits.at(-1)) + 1) % 10);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await first.getByLabel('Number on the new device').fill(wrong);
    await first.getByRole('button', { name: 'Link this device' }).click();
    if (attempt < 2) await expect(first.getByText('That is another number')).toBeVisible();
  }
  await expect(dialogTitle(first, 'The device was not linked')).toBeVisible();
  await check(first, 'refused');
  await first.getByRole('button', { name: 'Close' }).click();
  await expect(
    first.getByRole('region', { name: 'What happened' }).getByText('A device was not linked'),
  ).toBeVisible();
  await expect(second.getByRole('heading', { name: 'This browser was not linked' })).toBeVisible();
});

test('goes on after a reload of the new browser, and after the network was away', async ({
  browser,
}) => {
  const first = await signUp(browser, 'link_dan');
  const second = await newBrowser(browser);
  await enterCode(second, await showCode(first));
  const number = await readNumber(second);
  await second.reload();
  expect(await readNumber(second)).toBe(number);

  await expect(dialogTitle(first, 'Compare the numbers')).toBeVisible();
  await first.context().setOffline(true);
  await first.getByLabel('Number on the new device').fill(number);
  await first.getByRole('button', { name: 'Link this device' }).click();
  await expect(dialogTitle(first, 'Adding the device')).toBeVisible();
  await expect(first.getByText('No connection. The app keeps trying.')).toBeVisible();
  await check(first, 'offline');
  await first.context().setOffline(false);
  await expect(dialogTitle(first, 'The device is linked')).toBeVisible();
  await expect(second.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
});

test('a removed device is logged out and says so', async ({ browser }) => {
  const first = await signUp(browser, 'link_eve');
  const second = await newBrowser(browser);
  await enterCode(second, await showCode(first));
  await first.getByLabel('Number on the new device').fill(await readNumber(second));
  await first.getByRole('button', { name: 'Link this device' }).click();
  await first.getByRole('button', { name: 'Done' }).click();
  await expect(second.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });

  await first.getByRole('button', { name: /^Remove device/ }).click();
  await check(first, 'the question before removing');
  await first.getByRole('button', { name: 'Remove device', exact: true }).click();
  await expect(first.getByText('The device was removed.')).toBeVisible();
  await expect(second.getByRole('heading', { name: 'This browser was removed' })).toBeVisible();
  await check(second, 'the removed browser');
  await second.getByRole('button', { name: 'Delete everything here' }).click();
  await second.getByRole('button', { name: 'Delete keys and messages' }).click();
  await expect(second.getByLabel('Choose a username')).toBeVisible();
});

test('chats and safety numbers stay as they were', async ({ browser }) => {
  const [first, friend] = [await signUp(browser, 'link_fay'), await signUp(browser, 'link_gus')];
  await befriend(first, friend, ['link_fay', 'link_gus']);
  const numberOf = async () => {
    await friend.getByRole('button', { name: 'Check safety number' }).click();
    const digits = await friend.locator('dialog[open] .digits').innerText();
    await friend.keyboard.press('Escape');
    return digits;
  };
  const before = await numberOf();
  const second = await newBrowser(browser);
  await enterCode(second, await showCode(first));
  await first.getByLabel('Number on the new device').fill(await readNumber(second));
  await first.getByRole('button', { name: 'Link this device' }).click();
  await expect(dialogTitle(first, 'The device is linked')).toBeVisible();
  await send(friend, 'Still there?');
  await expect(message(friend, 'Still there?')).toContainText(/Delivered|Read/);
  expect(await numberOf()).toBe(before);
});

test('asks for the passphrase before it shows a code', async ({ browser }) => {
  const first = await signUp(browser, 'link_hal');
  await first.getByRole('link', { name: 'Security', exact: true }).click();
  await first.getByRole('button', { name: 'Set a passphrase' }).click();
  await setPassphrase(first);
  await first.getByRole('button', { name: 'Link a device' }).click();
  await first.getByLabel('Your passphrase').fill('something else');
  await first.getByRole('button', { name: 'Show the code' }).click();
  await expect(first.getByText('That is not your passphrase.')).toBeVisible();
  await check(first, 'the passphrase');
  await first.getByLabel('Your passphrase').fill(PASSPHRASE);
  await first.getByRole('button', { name: 'Show the code' }).click();
  await expect(first.locator('.link-code')).toBeVisible();
});

test('the dark theme and a small phone show every step', async ({ browser }) => {
  const first = await signUp(browser, 'link_ida', { ...PHONE, colorScheme: 'dark' });
  const second = await newBrowser(browser, { ...PHONE, colorScheme: 'dark' });
  const code = await showCode(first);
  await check(first, 'the code, dark');
  // Every group of the code stays whole, so that it can be typed.
  expect(
    await first.locator('.link-code').evaluate((one) => one.scrollWidth <= one.clientWidth),
  ).toBe(true);
  await enterCode(second, code);
  const number = await readNumber(second);
  await check(second, 'the number, dark');
  await first.getByLabel('Number on the new device').fill(number);
  await check(first, 'comparing, dark');
  await first.getByRole('button', { name: 'Link this device' }).click();
  await expect(dialogTitle(first, 'The device is linked')).toBeVisible();
  await expect(second.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
  await check(second, 'the linked browser, dark');
});

test('scans the code where the browser can read QR codes', async ({ browser }) => {
  const first = await signUp(browser, 'link_jon');
  const code = await showCode(first);
  const context = await browser.newContext();
  // Neither the camera nor the reader is real here. This shows only what the page does with them.
  await context.addInitScript((text) => {
    const answers = ['https://example.com', text];
    const tracks: MediaStreamTrack[] = [];
    Object.assign(globalThis, {
      tracks,
      BarcodeDetector: class {
        static getSupportedFormats() {
          return Promise.resolve(['qr_code']);
        }
        detect() {
          return Promise.resolve([{ rawValue: answers.shift() ?? '' }]);
        }
      },
    });
    navigator.mediaDevices.getUserMedia = () => {
      const stream = document.createElement('canvas').captureStream(5);
      tracks.push(...stream.getTracks());
      return Promise.resolve(stream);
    };
    HTMLMediaElement.prototype.play = () => Promise.resolve();
  }, code);
  const second = await context.newPage();
  await second.goto('/');
  await openLinkForm(second);
  await second.getByRole('button', { name: 'Scan with the camera' }).click();
  const number = await readNumber(second);
  // The camera is off as soon as it has found the code.
  const states = await second.evaluate(() =>
    (globalThis as unknown as { tracks: MediaStreamTrack[] }).tracks.map((one) => one.readyState),
  );
  expect(states).toEqual(['ended']);
  // Scanning alone links nothing.
  await expect(dialogTitle(first, 'Compare the numbers')).toBeVisible();
  await first.getByLabel('Number on the new device').fill(number);
  await first.getByRole('button', { name: 'Link this device' }).click();
  await expect(second.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
});

test('says that the camera cannot be used, if it is refused', async ({ browser }) => {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    Object.assign(globalThis, {
      BarcodeDetector: { getSupportedFormats: () => Promise.resolve(['qr_code']) },
    });
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('No', 'NotAllowedError'));
  });
  const page = await context.newPage();
  await page.goto('/');
  await openLinkForm(page);
  await page.getByRole('button', { name: 'Scan with the camera' }).click();
  await expect(page.getByText('The camera cannot be used here')).toBeVisible();
  await check(page, 'no camera');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByLabel('Choose a username')).toBeVisible();
});

test.describe('on a normal server', () => {
  test.use({ baseURL: 'http://localhost:3100' });

  test('nothing of this can be seen, and the camera is off', async ({ browser }) => {
    const page = await newBrowser(browser);
    const response = await page.goto('/');
    expect(response?.headers()['permissions-policy']).toContain('camera=()');
    await expect(page.getByLabel('Choose a username')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('button', { name: /^Link this browser/ })).toBeHidden();
    const user = await signUp(browser, 'link_off');
    await user.getByRole('link', { name: 'Security', exact: true }).click();
    await expect(user.getByText('switched off on this server')).toBeVisible();
    await expect(user.getByRole('button', { name: 'Link a device' })).toHaveCount(0);
  });
});
