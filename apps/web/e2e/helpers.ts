import AxeBuilder from '@axe-core/playwright';
import {
  type Browser,
  type BrowserContextOptions,
  type Page,
  errors,
  expect,
} from '@playwright/test';

/** Opens a new, separate browser profile and signs up. */
export async function signUp(
  browser: Browser,
  username: string,
  options?: BrowserContextOptions,
): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  // Any script error or security policy violation fails the test.
  page.on('pageerror', (error) => {
    throw error;
  });
  page.on('console', (message) => {
    // The browser also logs answers such as 404, which are normal when searching for a user.
    const isHttpStatus = message.text().startsWith('Failed to load resource');
    // Safari does not know one of the hints in index.html, and says so.
    const isViewportHint = message.text().startsWith('Viewport argument key');
    // How WebKit on Linux reports close code 1013. The server sends it while another test's program
    // has locked the database, and the app then connects again.
    const isBusy = message.text().endsWith('Received invalid WebSocket response from the server');
    // Firefox reports a call without a network, which one test causes on purpose.
    const isLostCall = message.text().includes('WebRTC: ICE failed');
    if (message.type() === 'error' && !isHttpStatus && !isViewportHint && !isBusy && !isLostCall)
      throw new Error(`${username}: ${message.text()}`);
  });
  try {
    await page.goto('/', { timeout: 10_000 });
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;
    // On GitHub, WebKit sometimes never gets the first page of a new profile, while the server
    // answers the others at that moment. If it is something else, the test runs out of time.
    console.warn(`${username}: the first page did not come, trying again with a new profile`);
    await page.context().close();
    return signUp(browser, username, options);
  }
  await page.getByLabel('Choose a username').fill(username);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('status')).toHaveText('Connected', { timeout: 15_000 });
  // It opens by itself for a new account. Before that, a press on its button would close it.
  await expect(page.getByLabel('Find someone by username')).toBeVisible();
  return page;
}

export async function openChat(page: Page, peer: string): Promise<void> {
  const field = page.getByLabel('Find someone by username');
  if (!(await field.isVisible()))
    await page.getByRole('button', { name: 'New chat or group' }).click();
  await field.fill(peer);
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(page.getByRole('heading', { name: peer, level: 2 })).toBeVisible();
}

/**
 * Writes into the message box. On GitHub, WebKit once left it empty, while the page was busy with a
 * new message. If the page got the text or lost the focus, that is a fault of the app, and the test
 * fails. If the page never got it, the browser of the test is to blame, and it is typed again.
 */
export async function write(page: Page, text: string): Promise<void> {
  const box = page.getByLabel(/^Message to/);
  const before = await box.evaluateHandle((element) => {
    const state = { element, wasTyped: false };
    element.addEventListener('input', () => {
      state.wasTyped = true;
    });
    return state;
  });
  await box.fill(text);
  if ((await box.inputValue()) === text) return;
  const { wasTyped, hasFocus } = await before.evaluate(({ element, wasTyped }) => ({
    wasTyped,
    hasFocus: document.activeElement === element,
  }));
  if (browserName !== 'webkit' || wasTyped || !hasFocus)
    throw new Error(`The app lost "${text}" (${JSON.stringify({ wasTyped, hasFocus })})`);
  console.warn(`WebKit never gave "${text}" to the page, trying again`);
  await box.fill(text);
  await expect(box).toHaveValue(text);
}

export async function send(page: Page, text: string): Promise<void> {
  await write(page, text);
  await page.keyboard.press('Enter');
}

export const message = (page: Page, text: string) =>
  page.getByRole('article').filter({ hasText: text });

/** Which of the two it is depends on whether the other chat is open at that moment. */
export const ARRIVED = /Delivered|Read/;

const browserName = process.env['TEST_BROWSER'];
/** Only Chrome can be asked to allow the clipboard without a question. */
export const isChrome = browserName === undefined;

export const PHONE: BrowserContextOptions = {
  viewport: { width: 320, height: 640 },
  // Playwright cannot do this in Firefox.
  isMobile: browserName !== 'firefox',
  hasTouch: true,
};

/**
 * Runs the automatic accessibility rules, and checks that nothing scrolls sideways. The screen has
 * to be there already, or it may fade in during the check.
 */
export async function check(page: Page, screen: string): Promise<void> {
  // Colours are wrong while something fades in. It may also be cancelled.
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map(({ finished }) => finished)),
  );
  // On phones the list of chats fills the screen. It is a navigation landmark, not the main one.
  const { violations } = await new AxeBuilder({ page }).disableRules('landmark-one-main').analyze();
  const found = violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]);
  expect(found, screen).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow, `${screen} scrolls sideways`).toBeLessThanOrEqual(0);
}

/** Makes two users contacts, through the pages. Both end in the chat with each other. */
export async function befriend(a: Page, b: Page, names: [string, string]): Promise<void> {
  await openChat(a, names[1]);
  await a.getByRole('button', { name: 'Ask to be contacts' }).click();
  await openChat(b, names[0]);
  await b.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(a.getByText(`${names[1]} accepted your request`).last()).toBeVisible();
  // It appears a moment later and moves the buttons beside it, so a click could miss them.
  await expect(a.locator('.safety-button')).toBeVisible();
}

/** Opens the list of actions for a message and chooses one. */
export async function act(page: Page, text: string, action: string): Promise<void> {
  // By its own text, because an answer quotes the message.
  const article = page
    .getByRole('article')
    .filter({ has: page.locator('.message-text', { hasText: text }) });
  await article.hover();
  await article.getByRole('button', { name: 'More about this message' }).click();
  await page.getByRole('dialog').getByRole('button', { name: action, exact: true }).click();
}

export const PASSPHRASE = 'four quiet green kettles';

/** On the security page, with the form for a new passphrase open. */
export async function setPassphrase(page: Page): Promise<void> {
  await page.getByLabel('New passphrase', { exact: true }).fill(PASSPHRASE);
  await page.getByLabel('New passphrase again').fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Encrypt my data' }).click();
  await expect(page.getByRole('button', { name: 'Lock now' })).toBeVisible();
}

export async function unlock(page: Page): Promise<void> {
  await page.getByLabel('Passphrase').fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('status')).toHaveText('Connected', { timeout: 15_000 });
}

/** On the first device, up to the code. */
export async function showCode(page: Page): Promise<string> {
  await page.getByRole('link', { name: 'Security', exact: true }).click();
  await page.getByRole('button', { name: 'Link a device' }).click();
  await page.getByRole('button', { name: 'Show the code' }).click();
  await expect(page.getByRole('img', { name: 'QR code with the linking code' })).toBeVisible();
  return page.locator('.link-code').innerText();
}

export async function newBrowser(browser: Browser, options = {}): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  page.on('pageerror', (error) => {
    throw error;
  });
  await page.goto('/');
  return page;
}

export async function openLinkForm(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Link this browser to an account you have' }).click();
  await expect(page.getByLabel('Linking code')).toBeFocused();
}

export async function enterCode(page: Page, code: string): Promise<void> {
  await openLinkForm(page);
  await page.getByLabel('Linking code').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
}

const NUMBER = 'Type this number on your first device';

export async function readNumber(page: Page): Promise<string> {
  await expect(page.getByRole('heading', { name: NUMBER })).toBeFocused();
  return page.locator('.digits').innerText();
}

/** Makes a new browser another device of the account, through the pages. */
export async function linkBrowser(
  first: Page,
  { withChats = false, ...options }: BrowserContextOptions & { withChats?: boolean } = {},
): Promise<Page> {
  const browser = first.context().browser();
  if (!browser) throw new Error('No browser');
  const second = await newBrowser(browser, options);
  await enterCode(second, await showCode(first));
  await first.getByLabel('Number on the new device').fill(await readNumber(second));
  if (withChats) await first.getByLabel('Copy my chats to it').check();
  await first.getByRole('button', { name: 'Link this device' }).click();
  await first.getByRole('button', { name: 'Done' }).click();
  await expect(second.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
  return second;
}
