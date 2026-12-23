import { type Browser, type Page, expect, test } from '@playwright/test';

/** Opens a new, separate browser profile and signs up. */
async function signUp(browser: Browser, username: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  // Any script error or security policy violation fails the test.
  page.on('pageerror', (error) => {
    throw error;
  });
  page.on('console', (message) => {
    // The browser also logs answers such as 404, which are normal when searching for a user.
    const isHttpStatus = message.text().startsWith('Failed to load resource');
    if (message.type() === 'error' && !isHttpStatus)
      throw new Error(`${username}: ${message.text()}`);
  });
  await page.goto('/');
  await page.getByLabel('Choose a username').fill(username);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('status')).toHaveText('Connected');
  return page;
}

async function openChat(page: Page, peer: string): Promise<void> {
  await page.getByLabel('Find someone by username').fill(peer);
  await page.getByRole('button', { name: 'Find' }).click();
  await expect(page.getByRole('heading', { name: peer, level: 2 })).toBeVisible();
}

async function send(page: Page, text: string): Promise<void> {
  await page.getByLabel(/^Message to/).fill(text);
  await page.keyboard.press('Enter');
}

const message = (page: Page, text: string) => page.getByRole('article').filter({ hasText: text });

test('two users sign up, chat, reload and still see their history', async ({ browser }) => {
  const [alice, bob] = await Promise.all([signUp(browser, 'alice'), signUp(browser, 'bob')]);

  await openChat(alice, 'bob');
  await send(alice, 'Hi Bob! Lunch at noon?');
  await expect(message(alice, 'Lunch at noon?')).toContainText('Delivered');

  await bob.getByRole('link', { name: /alice/ }).click();
  await expect(message(bob, 'Hi Bob! Lunch at noon?')).toBeVisible();
  await send(bob, 'Yes, see you there!');
  await expect(message(alice, 'Yes, see you there!')).toBeVisible();
  await expect(message(bob, 'Yes, see you there!')).toContainText('Delivered');

  for (const page of [alice, bob]) {
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('Connected');
    await expect(page.getByRole('article')).toHaveCount(2);
    await expect(message(page, 'Hi Bob! Lunch at noon?')).toBeVisible();
    await expect(message(page, 'Yes, see you there!')).toBeVisible();
  }

  await send(alice, 'Still works after reloading');
  await expect(message(bob, 'Still works after reloading')).toBeVisible();
  await expect(message(alice, 'Still works after reloading')).toContainText('Delivered');
});

test('a message waits as sent until the other user is back', async ({ browser }) => {
  const [carol, dave] = await Promise.all([signUp(browser, 'carol'), signUp(browser, 'dave')]);
  await dave.goto('about:blank');
  await openChat(carol, 'dave');
  await send(carol, 'Are you there?');
  await expect(message(carol, 'Are you there?')).toContainText('Sent');
  await dave.goto('/');
  await expect(dave.getByRole('link', { name: /carol.*Are you there\?.*1 unread/ })).toBeVisible();
  await expect(message(carol, 'Are you there?')).toContainText('Delivered');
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
  await expect(frank).toHaveTitle('E2EE Chat');
});

test('works with the keyboard alone', async ({ browser }) => {
  const [grace] = await Promise.all([signUp(browser, 'grace'), signUp(browser, 'heidi')]);
  await grace.keyboard.press('Tab');
  await expect(grace.getByLabel('Find someone by username')).toBeFocused();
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
  await expect(message(first, 'From the first tab')).toContainText('Delivered');
  const second = await first.context().newPage();
  await second.goto('/');
  await expect(second.getByRole('heading')).toHaveText('This chat is open in another tab');
  await second.getByRole('button', { name: 'Use this tab' }).click();
  await expect(second.getByRole('status')).toHaveText('Connected');
  await expect(first.getByRole('heading')).toHaveText('This chat is open in another tab');

  // Moving the account back and forth does not disturb the encryption.
  await peer.getByRole('link', { name: /ivan/ }).click();
  await send(peer, 'Hello second tab');
  await second.getByRole('link', { name: /kim/ }).click();
  await expect(message(second, 'Hello second tab')).toBeVisible();
  await send(second, 'From the second tab');
  await expect(message(second, 'From the second tab')).toContainText('Delivered');
  await first.getByRole('button', { name: 'Use this tab' }).click();
  await expect(message(first, 'Hello second tab')).toBeVisible();
  await send(first, 'Back in the first tab');
  await expect(message(first, 'Back in the first tab')).toContainText('Delivered');
  await expect(peer.getByRole('article')).toHaveCount(4);
  await expect(peer.getByText('Could not decrypt')).toHaveCount(0);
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
