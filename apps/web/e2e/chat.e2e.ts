import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { type Page, expect, test } from '@playwright/test';
import { openDatabase } from '../../server/src/database.ts';
import { SERVER_ENV } from '../playwright.config.ts';
import { ARRIVED, message, openChat, send, signUp } from './helpers.ts';

// Otherwise the pages of all tests stay open until the end, which slows the later ones down.
test.afterEach(({ browser }) => Promise.all(browser.contexts().map((context) => context.close())));

test('two users sign up, chat, reload and still see their history', async ({ browser }) => {
  const [alice, bob] = await Promise.all([signUp(browser, 'alice'), signUp(browser, 'bob')]);

  await openChat(alice, 'bob');
  await send(alice, 'Hi Bob! Lunch at noon?');
  await expect(message(alice, 'Lunch at noon?')).toContainText(ARRIVED);

  await bob.getByRole('link', { name: /alice/ }).click();
  await expect(message(bob, 'Hi Bob! Lunch at noon?')).toBeVisible();
  await send(bob, 'Yes, see you there!');
  await expect(message(alice, 'Yes, see you there!')).toBeVisible();
  await expect(message(bob, 'Yes, see you there!')).toContainText(ARRIVED);

  for (const page of [alice, bob]) {
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('Connected');
    await expect(page.getByRole('article')).toHaveCount(2);
    await expect(message(page, 'Hi Bob! Lunch at noon?')).toBeVisible();
    await expect(message(page, 'Yes, see you there!')).toBeVisible();
  }

  await send(alice, 'Still works after reloading');
  await expect(message(bob, 'Still works after reloading')).toBeVisible();
  await expect(message(alice, 'Still works after reloading')).toContainText(ARRIVED);
});

test('a message waits as sent until the other user is back', async ({ browser }) => {
  const [carol, dave] = await Promise.all([signUp(browser, 'carol'), signUp(browser, 'dave')]);
  await dave.goto('about:blank');
  await openChat(carol, 'dave');
  await send(carol, 'Are you there?');
  await expect(message(carol, 'Are you there?')).toContainText('Sent');
  await dave.goto('/');
  await expect(dave.getByRole('link', { name: /carol.*Are you there\?.*1 unread/ })).toBeVisible();
  await expect(message(carol, 'Are you there?')).toContainText(ARRIVED);
});

test('a message that the server holds back is noticed', async ({ browser }) => {
  const [nina, omar] = await Promise.all([signUp(browser, 'nina'), signUp(browser, 'omar')]);
  await omar.goto('about:blank');
  await openChat(nina, 'omar');
  await send(nina, 'The first one');
  await expect(message(nina, 'The first one')).toContainText('Sent');
  const db = openDatabase(SERVER_ENV.DATABASE_PATH);
  db.exec("DELETE FROM messages WHERE sender_id = (SELECT id FROM users WHERE username = 'nina')");
  db.close();
  await send(nina, 'The second one');
  await omar.goto('/#/nina');
  await expect(message(omar, 'The second one')).toBeVisible();
  const notice = omar.locator('.missing');
  await expect(notice).toContainText('1 message from nina is missing.');
  // The message list gets the free space, not the notice.
  expect((await notice.boundingBox())?.height).toBeLessThan(150);
});

test('HTML in a message is shown as text, and the page blocks injected scripts', async ({
  browser,
}) => {
  const [erin, frank] = await Promise.all([signUp(browser, 'erin'), signUp(browser, 'frank')]);
  const attack = '<img src=x onerror="document.title=\'hacked\'"><b>bold</b>';
  await openChat(erin, 'frank');
  await send(erin, attack);
  await frank.getByRole('link', { name: /erin/ }).click();
  await expect(message(frank, attack)).toBeVisible();
  await expect(frank.getByRole('log').locator('img, b')).toHaveCount(0);

  // Even code that is already running cannot turn text into HTML, or use eval.
  frank.removeAllListeners('console');
  const results = await frank.evaluate(async () => {
    // The browser lifts these rules for code run directly by a debugger, but not for timers.
    await new Promise((resolve) => setTimeout(resolve));
    const attempts = [
      () => Reflect.set(document.body, 'innerHTML', '<p>x</p>'),
      () => void (0, eval)('1'),
      () => Reflect.set(document.createElement('script'), 'text', '1'),
    ];
    return attempts.map((attempt) => {
      try {
        attempt();
        return 'allowed';
      } catch {
        return 'blocked';
      }
    });
  });
  expect(results).toEqual(['blocked', 'blocked', 'blocked']);
  await expect(frank).toHaveTitle('AEGIS');
});

test('works with the keyboard alone', async ({ browser }) => {
  const [grace] = await Promise.all([signUp(browser, 'grace'), signUp(browser, 'heidi')]);
  const find = grace.getByLabel('Find someone by username');
  await expect(find).toBeFocused(); // The first step after signing up.
  // The button for a new chat, the search, the width of the column, Security, and Contacts.
  for (let step = 0; step < 6; step += 1) await grace.keyboard.press('Shift+Tab');
  await expect(grace.getByRole('button', { name: /^Go to/ })).toBeFocused();
  for (let step = 0; step < 6; step += 1) await grace.keyboard.press('Tab');
  await expect(find).toBeFocused();
  await grace.keyboard.type('nobody_here');
  await grace.keyboard.press('Enter');
  await expect(grace.getByRole('alert').first()).toContainText('Nobody is called nobody_here');
  await grace.keyboard.press('Control+A');
  await grace.keyboard.type('heidi');
  await grace.keyboard.press('Enter');
  await expect(grace.getByLabel('Message to heidi')).toBeFocused();
  await grace.keyboard.type('Line one');
  await grace.keyboard.press('Shift+Enter');
  await grace.keyboard.type('Line two');
  await grace.keyboard.press('Enter');
  await expect(message(grace, 'Line one')).toContainText('Line one\nLine two', {
    useInnerText: true,
  });
  await expect(grace.getByLabel('Message to heidi')).toHaveValue('');
});

test('a second tab does not use the account until asked', async ({ browser }) => {
  const [first, peer] = await Promise.all([signUp(browser, 'ivan'), signUp(browser, 'kim')]);
  await openChat(first, 'kim');
  await send(first, 'From the first tab');
  await expect(message(first, 'From the first tab')).toContainText(ARRIVED);
  const second = await first.context().newPage();
  await second.goto('/');
  await expect(second.getByRole('heading')).toHaveText(
    'This chat is open in another tab or window',
  );
  await second.getByRole('button', { name: 'Use it here' }).click();
  await expect(second.getByRole('status')).toHaveText('Connected');
  await expect(first.getByRole('heading')).toHaveText('This chat is open in another tab or window');

  // Moving the account back and forth does not disturb the encryption.
  await peer.getByRole('link', { name: /ivan/ }).click();
  await send(peer, 'Hello second tab');
  await second.getByRole('link', { name: /kim/ }).click();
  await expect(message(second, 'Hello second tab')).toBeVisible();
  await send(second, 'From the second tab');
  await expect(message(second, 'From the second tab')).toContainText(ARRIVED);
  await first.getByRole('button', { name: 'Use it here' }).click();
  await expect(message(first, 'Hello second tab')).toBeVisible();
  await send(first, 'Back in the first tab');
  await expect(message(first, 'Back in the first tab')).toContainText(ARRIVED);
  await expect(peer.getByRole('article')).toHaveCount(4);
  await expect(peer.getByText('Could not decrypt')).toHaveCount(0);
});

test('a swapped key removes the verified mark and blocks sending', async ({ browser }) => {
  const [lara, milo] = await Promise.all([signUp(browser, 'lara'), signUp(browser, 'milo')]);
  await openChat(lara, 'milo');
  await send(lara, 'Hi Milo');
  await expect(message(lara, 'Hi Milo')).toContainText(ARRIVED);
  await milo.getByRole('link', { name: /lara/ }).click();

  const digits = async (page: Page) => {
    await page.getByRole('button', { name: /safety number|Verified/ }).click();
    const text = await page.getByRole('dialog').locator('.digits').innerText();
    return text.replace(/\s/g, '');
  };
  const number = await digits(lara);
  expect(number).toMatch(/^\d{60}$/);
  expect(await digits(milo)).toBe(number);
  await expect(lara.getByRole('img', { name: /QR code/ })).toBeVisible();
  await expect(lara.getByRole('dialog')).toContainText('in person or on a call, not in this chat');
  await lara.getByRole('button', { name: 'Mark as verified' }).click();
  await expect(lara.getByRole('button', { name: 'Verified' })).toBeVisible();
  await expect(lara.getByText('Encrypted for milo only')).toBeVisible();
  await lara.getByRole('button', { name: 'Verified' }).click();
  await lara.getByLabel('Or enter the number from milo').fill(number);
  await lara.getByRole('button', { name: 'Compare' }).click();
  await expect(lara.locator('#compare-result')).toHaveText('The numbers are the same.');
  await lara.getByRole('button', { name: 'Close' }).click();
  await expect(milo.getByText('keys not compared yet')).toBeVisible();

  // Outside the browser, others may see the screen. The user wants no names there.
  const outside: string[] = [];
  await lara.exposeFunction('noteOutside', (text: string) => outside.push(text));
  await lara.evaluate(() => {
    const note = (window as unknown as { noteOutside: (text: string) => void }).noteOutside;
    const Outside = function (title: string, options: NotificationOptions) {
      note(`${title}: ${options.body ?? ''}`);
    };
    window.Notification = Object.assign(Outside, {
      permission: 'granted',
      requestPermission: () => Promise.resolve('granted'),
    }) as unknown as typeof Notification;
  });
  await lara.evaluate(() => (location.hash = '#settings-preferences'));
  await lara.getByLabel(/^Show them outside the browser too/).click();
  await expect(lara.getByLabel(/^Show them outside the browser too/)).toBeChecked();
  await lara.getByLabel(/^Show who wrote/).click();
  await expect(lara.getByLabel(/^Show who wrote/)).not.toBeChecked();
  await lara.evaluate(() => {
    document.hasFocus = () => false;
    location.hash = '#/milo';
  });
  await expect(lara.getByLabel('Message to milo')).toBeVisible();

  const swapKeys = fileURLToPath(new URL('../../server/demo/swap-keys.ts', import.meta.url));
  await promisify(execFile)(
    process.execPath,
    ['--conditions=development', swapKeys, 'milo', 'lara'],
    { env: { ...process.env, ...SERVER_ENV } },
  );

  // The attacker logged in, so Milo's own app looks again and finds keys that are not his.
  await milo.getByRole('button', { name: 'Close' }).click();
  await milo.getByRole('link', { name: /^Security/ }).click();
  await expect(milo.getByRole('region', { name: 'What happened' })).toContainText(
    'The server has other keys for your account',
  );
  await expect(milo.getByRole('region', { name: 'Your keys' })).toContainText('Not your keys');

  await expect(lara.getByRole('alert')).toContainText('The keys for milo have changed');
  await expect
    .poll(() => outside)
    .toContain('AEGIS: There is a security warning. Open the app to see it.');
  expect(outside.join()).not.toContain('milo');
  await expect(lara.getByRole('button', { name: 'Verified' })).toHaveCount(0);
  await expect(lara.getByLabel('Message to milo')).toHaveCount(0);
  await expect(lara.getByText('trust me')).toHaveCount(0);
  // The result for the old number must not stand below the new one.
  await lara.getByRole('button', { name: 'Show new safety number' }).click();
  await expect(lara.locator('#compare-result')).toBeEmpty();
  await expect(lara.getByLabel('Or enter the number from milo')).toHaveValue('');
  await lara.reload();
  await lara.getByRole('button', { name: 'Show new safety number' }).click();
  await expect(lara.getByRole('dialog').locator('.digits')).toBeVisible();
  await expect(lara.getByRole('button', { name: 'Mark as verified' })).toHaveCount(0);
  await lara.getByRole('button', { name: 'Close' }).click();
  await lara.getByRole('button', { name: 'Accept new keys' }).click();
  await lara.getByRole('button', { name: 'Do not accept' }).click();
  await expect(lara.getByLabel('Message to milo')).toHaveCount(0);
  await lara.getByRole('button', { name: 'Accept new keys' }).click();
  await lara.getByRole('button', { name: 'Accept the keys' }).click();
  await expect(lara.getByLabel('Message to milo')).toBeVisible();
  expect(await digits(lara)).not.toBe(number);
});

test('a taken username is explained', async ({ browser }) => {
  await signUp(browser, 'judy');
  const other = await (await browser.newContext()).newPage();
  await other.goto('/');
  await other.getByLabel('Choose a username').fill('Judy');
  await other.keyboard.press('Enter');
  await expect(other.getByRole('alert')).toHaveText(/judy is taken/);
  await expect(other.getByLabel('Choose a username')).toBeFocused();
});
