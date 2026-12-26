/** Takes the screenshots for the README. Run: npm run screenshots */
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { type Browser, type Page, chromium } from '@playwright/test';
import { openDatabase } from '../../server/src/database.ts';
import { createChatServer } from '../../server/src/server.ts';

const folder = fileURLToPath(new URL('../../../docs/images', import.meta.url));
const allowedOrigins: string[] = [];
const server = createChatServer({
  db: openDatabase(':memory:'),
  config: { allowedOrigins },
  log: () => undefined,
  webRoot: fileURLToPath(new URL('../dist', import.meta.url)),
});
server.http.listen(0, 'localhost');
await once(server.http, 'listening');
const url = `http://localhost:${String((server.http.address() as AddressInfo).port)}`;
allowedOrigins.push(url);

const desktop = { width: 1280, height: 760 };
const phone = { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true };

async function open(
  browser: Browser,
  colorScheme: 'light' | 'dark',
  options: object = { viewport: desktop },
) {
  const context = await browser.newContext({
    colorScheme,
    ...options,
    locale: 'en-GB',
    reducedMotion: 'reduce', // Nothing is caught halfway through a transition.
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(url);
  return page;
}

async function signUp(page: Page, username: string) {
  await page.getByLabel('Choose a username').fill(username);
  await page.keyboard.press('Enter');
  await page.getByText('Connected').waitFor();
}

async function openChat(page: Page, peer: string) {
  const field = page.getByLabel('Find someone by username');
  if (!(await field.isVisible()))
    await page.getByRole('button', { name: 'New chat or group' }).click();
  await field.fill(peer);
  await page.keyboard.press('Enter');
  await page.getByLabel(`Message to ${peer}`).waitFor();
}

const article = (page: Page, text: string) => page.getByRole('article').filter({ hasText: text });

async function say(page: Page, peer: string, text: string) {
  if (!page.url().endsWith(`#/${peer}`)) await openChat(page, peer);
  await page.getByLabel(`Message to ${peer}`).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await article(page, text).waitFor();
}

async function shoot(page: Page, name: string) {
  // Otherwise the last pressed button shows its name.
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${folder}/${name}.png` });
}

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const maya = await open(browser, 'light');
  await maya.getByLabel('Choose a username').fill('maya');
  await shoot(maya, 'sign-up');
  await signUp(maya, 'maya');

  const tom = await open(browser, 'dark', phone);
  await signUp(tom, 'tom');
  const lena = await open(browser, 'dark');
  await signUp(lena, 'lena');
  await say(lena, 'maya', 'The train tickets are booked, seats 41 and 42.');
  await maya.getByRole('link', { name: /The train tickets/ }).waitFor();
  // Its notice would cover part of the page.
  await maya.locator('.notices .icon-button').click();

  const conversation = [
    [tom, 'maya', 'Did you find the spare key?'],
    [maya, 'tom', 'Yes, it was in the blue bowl all along.'],
    [maya, 'tom', 'I am bringing it on Saturday.\nIs ten too early?'],
    [tom, 'maya', 'Ten is fine. The bakery opens at nine, so I can get bread on the way.'],
    [maya, 'tom', 'Perfect. Rye, if they have it.'],
  ] as const;
  await openChat(maya, 'tom');
  for (const [page, peer, text] of conversation) {
    await say(page, peer, text);
    const other = page === maya ? tom : maya;
    await article(other, text).waitFor();
  }

  // Tom goes offline, so the last message waits on the server.
  await tom.waitForTimeout(300);
  await shoot(tom, 'phone-dark');
  await tom.goto('about:blank');
  await say(maya, 'tom', 'And tell Ana she is invited too.');
  await maya.getByText('Sent', { exact: true }).waitFor();
  await shoot(maya, 'chat-light');
  await maya.emulateMedia({ colorScheme: 'dark' });
  await shoot(maya, 'chat-dark');
  await maya.getByRole('link', { name: 'Settings', exact: true }).click();
  await maya.getByRole('heading', { name: 'Settings' }).waitFor();
  await shoot(maya, 'settings');
  await maya.getByRole('link', { name: 'Security', exact: true }).click();
  await maya.getByRole('heading', { name: 'Security', exact: true }).waitFor();
  await maya.getByText('Not compared yet').waitFor();
  await shoot(maya, 'security');

  const lab = await open(browser, 'light');
  await lab.goto(`${url}/lab.html`);
  await lab.getByLabel('swaps in its own keys').check();
  await lab.getByText('The numbers differ').waitFor();
  const attack = lab.getByRole('region', { name: 'Man in the middle' });
  await attack.screenshot({ path: `${folder}/security-lab.png` });
} finally {
  await browser.close();
  server.close();
}
