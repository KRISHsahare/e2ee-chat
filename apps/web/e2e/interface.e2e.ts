/** Every control outside the message flow, on wide screens and on phones. */
import { expect, test } from '@playwright/test';
import {
  ARRIVED,
  PHONE,
  isChrome,
  check,
  message,
  openChat,
  send,
  setPassphrase,
  signUp,
} from './helpers.ts';

for (const colorScheme of ['light', 'dark'] as const) {
  for (const [size, options] of [
    ['wide', {}],
    ['phone', PHONE],
  ] as const) {
    test(`every screen is accessible (${colorScheme}, ${size})`, async ({ browser }) => {
      test.setTimeout(60_000);
      const names = [`eva_${colorScheme}_${size}`, `max_${colorScheme}_${size}`] as const;
      const settings = { ...options, colorScheme };
      const start = await (await browser.newContext(settings)).newPage();
      await start.goto('/');
      await start.getByLabel('Choose a username').fill('x');
      await start.keyboard.press('Enter');
      await expect(start.getByRole('alert')).toContainText('does not fit');
      await check(start, 'sign-up with an error');
      await start.goto('/lab.html');
      await start.getByRole('button', { name: 'Deliver the message' }).click();
      await check(start, 'lab');

      const eva = await signUp(browser, names[0], settings);
      const max = await signUp(browser, names[1]);
      await check(eva, 'no chats');
      await openChat(max, names[0]);
      await send(max, 'Hello Eva');
      await expect(eva.getByRole('link', { name: /Hello Eva/ })).toBeVisible();
      await check(eva, 'a chat in the list');
      await eva.getByRole('link', { name: /Hello Eva/ }).click();
      await eva.getByLabel(/^Message to/).fill('Hello Max');
      await eva.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(message(eva, 'Hello Max')).toContainText(ARRIVED);
      await check(eva, 'conversation');
      await eva.getByRole('button', { name: 'Check safety number' }).click();
      await check(eva, 'safety number');
      await eva.getByRole('button', { name: 'Mark as verified' }).click();
      await eva.getByRole('link', { name: 'Details' }).click();
      await expect(eva.getByText('Compared by you')).toBeVisible();
      await check(eva, 'details');
      await eva.goto('/#settings');
      await expect(eva.getByRole('heading', { name: 'Settings', level: 2 })).toBeVisible();
      await check(eva, 'settings');
      await eva.getByRole('button', { name: 'Delete account' }).click();
      await check(eva, 'dialog');
      await eva.getByRole('button', { name: 'Keep account' }).click();
      await eva.getByRole('link', { name: 'Preferences' }).click();
      await expect(eva.getByRole('group', { name: 'Appearance' })).toBeVisible();
      await check(eva, 'preferences');
      await eva.getByRole('link', { name: 'Privacy' }).click();
      await expect(eva.getByRole('heading', { name: 'Privacy' })).toBeVisible();
      await check(eva, 'privacy');
      await eva.getByRole('link', { name: 'Open security' }).click();
      await expect(eva.getByText('This browser', { exact: true })).toBeVisible();
      await check(eva, 'security');
      await eva.getByRole('button', { name: 'Make a backup' }).click();
      await eva.getByRole('button', { name: 'Set a passphrase' }).click();
      await expect(eva.getByText('Your recovery code')).toBeVisible();
      await check(eva, 'security with open forms');
      await setPassphrase(eva);
      await check(eva, 'security with a passphrase');
      await eva.reload();
      await eva.getByLabel('Passphrase').fill('wrong');
      await eva.keyboard.press('Enter');
      await expect(eva.getByRole('alert')).toContainText('not the passphrase');
      await eva.getByText('I forgot the passphrase').click();
      await check(eva, 'locked');
    });
  }
}

// Otherwise the pages of all tests stay open until the end, which slows the later ones down.
test.afterEach(({ browser }) => Promise.all(browser.contexts().map((context) => context.close())));

test('settings: theme, copying the username and deleting the account', async ({ browser }) => {
  const page = await signUp(browser, 'olga', {
    colorScheme: 'light',
    ...(isChrome ? { permissions: ['clipboard-read', 'clipboard-write'] } : {}),
  });
  await page.getByRole('button', { name: 'Copy my username' }).click();
  await expect(page.getByText('Copied')).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
  await page.getByRole('link', { name: 'Preferences' }).click();
  await page.getByLabel('Dark').check();
  expect(await scheme()).toBe('dark');
  await page.reload();
  await expect(page.getByLabel('Dark')).toBeChecked();
  expect(await scheme()).toBe('dark');
  /** Whether the bars of a phone's browser get the colour of the page. */
  const barsMatch = () =>
    page.evaluate(() => {
      const bars = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
      const probe = document.createElement('i');
      probe.style.color = bars.find(({ media }) => matchMedia(media).matches)?.content ?? '';
      document.body.append(probe);
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color === getComputedStyle(document.documentElement).backgroundColor;
    });
  expect(await barsMatch()).toBe(true);
  await page.getByLabel('Light').check();
  expect(await barsMatch()).toBe(true);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await barsMatch()).toBe(true);
  await page.getByLabel('Automatic').check();
  expect(await barsMatch()).toBe(true);
  await page.getByRole('link', { name: 'Account' }).click();
  await page.getByRole('button', { name: 'Copy username' }).click();
  await expect(page.getByText('Copied')).toBeVisible();
  if (isChrome) {
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('olga');
  }

  const remove = page.getByRole('button', { name: 'Delete account' });
  await remove.click();
  await page.getByRole('button', { name: 'Keep account' }).click();
  await expect(page.getByRole('status')).toHaveText('Connected');
  await remove.click();
  await page.getByRole('button', { name: 'Delete keys and messages' }).click();
  await expect(page.getByLabel('Choose a username')).toBeVisible();
  const databases = await page.evaluate(() => indexedDB.databases());
  expect(databases).toEqual([]);
  await page.reload();
  await expect(page.getByLabel('Choose a username')).toBeVisible();
});

test('a busy button does not answer a press', async ({ page }) => {
  await page.goto('/');
  const button = page.getByRole('button', { name: 'Create account' });
  const scale = async () => {
    await button.hover();
    await page.mouse.down();
    await page.waitForTimeout(200);
    const { transform } = await button.evaluate((one) => ({
      transform: getComputedStyle(one).transform,
    }));
    await page.mouse.move(0, 0); // Letting go somewhere else presses nothing.
    await page.mouse.up();
    return transform;
  };
  expect(await scale()).toBe('matrix(0.97, 0, 0, 0.97, 0, 0)');
  await button.evaluate((one) => {
    one.setAttribute('aria-disabled', 'true');
  });
  await expect.poll(scale).toBe('none');
});

test('dialogs move with a mouse, but are there at once with the keyboard', async ({ browser }) => {
  test.skip(!isChrome, 'Other browsers close dialogs at once, or cannot be tested reliably');
  const page = await signUp(browser, 'dia_ida', { viewport: { width: 1100, height: 700 } });
  await page.getByRole('link', { name: 'Settings' }).click();
  /** What moved since the last call. */
  const moved = await page.evaluateHandle(() => {
    const seen: string[] = [];
    document.addEventListener('transitionrun', ({ target, propertyName, pseudoElement }) => {
      if (!(target instanceof HTMLDialogElement) || pseudoElement) return;
      if (!['opacity', 'scale'].includes(propertyName)) return;
      seen.push(`${target.open ? 'in' : 'out'} ${propertyName}`);
    });
    return seen;
  });
  const next = async () => {
    // Nothing may still be running, and events of the last frame have to arrive.
    await page.waitForTimeout(300);
    return moved.evaluate((seen) => seen.splice(0).sort());
  };
  const open = page.getByRole('button', { name: 'Delete account' });
  const keep = page.getByRole('button', { name: 'Keep account' });

  await open.click();
  expect(await next()).toEqual(['in opacity', 'in scale']);
  await keep.click();
  await expect(open).toBeFocused();
  // The page works while the dialog leaves.
  await page.getByLabel('About you').click({ force: true });
  await expect(page.getByLabel('About you')).toBeFocused({ timeout: 100 });
  expect(await next()).toEqual(['out opacity', 'out scale']);
  await expect(page.locator('dialog:visible')).toHaveCount(0);

  await open.press('Enter');
  await expect(keep).toBeFocused();
  expect(await next()).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  expect(await next()).toEqual([]);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('heading', { name: 'Settings', level: 2 }).click();
  await open.click();
  expect(await next()).toEqual(['in opacity']);
  await keep.click();
  expect(await next()).toEqual(['out opacity']);
});

test('wide screens: the details slide in, but not with the keyboard', async ({ browser }) => {
  test.skip(!isChrome, 'Others decide differently whether the keyboard was used.');
  const [page] = await Promise.all([
    signUp(browser, 'det_ivo', { viewport: { width: 1440, height: 700 } }),
    signUp(browser, 'det_jan'),
  ]);
  await openChat(page, 'det_jan');
  /** What moved since the last call, and whether the page was wider than the window meanwhile. */
  const moved = await page.evaluateHandle(() => {
    const seen: string[] = [];
    document.addEventListener('transitionrun', ({ target, propertyName }) => {
      if (!(target as Element).matches('.details')) return;
      seen.push(propertyName);
      if (document.documentElement.scrollWidth > innerWidth) seen.push('too wide');
    });
    return seen;
  });
  const next = async () => {
    await page.waitForTimeout(300); // Events of the last frame have to arrive.
    return moved.evaluate((seen) => seen.splice(0).sort());
  };
  const link = page.getByRole('main').getByRole('link', { name: 'Details' });
  const details = page.getByRole('complementary', { name: 'Details' });
  const close = async () => {
    await link.click();
    await expect(details).toBeHidden();
    expect(await next(), 'it leaves at once').toEqual([]);
  };

  await link.click();
  expect(await next()).toEqual(['opacity', 'transform']);
  await close();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await link.click();
  expect(await next(), 'reduced motion').toEqual(['opacity']);
  await close();
  await page.emulateMedia({ reducedMotion: null });
  // Here the details take the place of the chat.
  await page.setViewportSize({ width: 1100, height: 700 });
  await link.click();
  await expect(details).toBeVisible();
  expect(await next(), 'in place of the chat').toEqual([]);
  await page.getByRole('link', { name: 'Close details' }).click();
  // The same link opens and closes them, so this has to be done first.
  await expect(details).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 700 });
  await link.press('Enter');
  await expect(details).toBeVisible();
  expect(await next(), 'keyboard').toEqual([]);
});

test('a user called settings can be written to', async ({ browser }) => {
  const [paula] = await Promise.all([signUp(browser, 'paula'), signUp(browser, 'settings')]);
  await openChat(paula, 'settings');
  await send(paula, 'Unusual name');
  await expect(message(paula, 'Unusual name')).toContainText(ARRIVED);
});

test('details: undo the verification and delete the chat', async ({ browser }) => {
  const [quinn, rosa] = await Promise.all([signUp(browser, 'quinn'), signUp(browser, 'rosa')]);
  await openChat(quinn, 'rosa');
  const details = quinn.getByRole('complementary', { name: 'Details' });
  const link = quinn.getByRole('main').getByRole('link', { name: 'Details' });
  await expect(details).toBeHidden();
  await link.click();
  await quinn.getByRole('link', { name: 'Close details' }).click();
  await expect(details).toBeHidden();
  await link.click();
  await expect(details).toBeVisible();
  await expect(quinn.getByRole('button', { name: 'Delete chat' })).toHaveCount(0);
  await send(quinn, 'Hi Rosa');
  await quinn.getByRole('button', { name: 'Compare numbers' }).click();
  await quinn.getByRole('button', { name: 'Mark as verified' }).click();
  await expect(quinn.getByText('Encrypted for rosa only')).toBeVisible();
  await quinn.getByRole('button', { name: 'Undo verification' }).click();
  await expect(quinn.getByText('keys not compared yet')).toBeVisible();

  await quinn.getByLabel('Message to rosa').fill('An unsent draft');
  await quinn.getByRole('button', { name: 'Delete chat' }).click();
  await quinn.getByRole('button', { name: 'Keep the chat' }).click();
  await expect(quinn.locator('dialog:visible')).toHaveCount(0);
  await expect(message(quinn, 'Hi Rosa')).toBeVisible();
  await quinn.getByRole('button', { name: 'Delete chat' }).click();
  await quinn.getByRole('dialog').getByRole('button', { name: 'Delete chat' }).click();
  await expect(quinn.getByRole('heading', { name: 'Start your first chat' })).toBeVisible();
  await expect(quinn.getByRole('link', { name: /rosa/ })).toHaveCount(0);
  await quinn.reload();
  // The app logs in again, and a search in that moment can still use the old login.
  await expect(quinn.getByRole('status')).toHaveText('Connected');
  await openChat(quinn, 'rosa');
  await expect(quinn.getByRole('article')).toHaveCount(0);
  await expect(quinn.getByLabel('Message to rosa')).toHaveValue('');
  await rosa.getByRole('link', { name: /quinn/ }).click();
  await send(rosa, 'Still here');
  await expect(message(quinn, 'Still here')).toBeVisible();
});

test('a failed message is explained and can be sent again', async ({ browser }) => {
  const sam = await signUp(browser, 'sam');
  await sam.goto('/#/tina');
  await send(sam, 'Are you new here?');
  await expect(message(sam, 'Are you new here?')).toContainText('tina does not have an account');
  const tina = await signUp(browser, 'tina');
  await sam.getByRole('button', { name: 'Send again' }).click();
  await expect(message(sam, 'Are you new here?')).toContainText(ARRIVED);
  await expect(sam.getByRole('article')).toHaveCount(1);
  await expect(tina.getByRole('link', { name: /Are you new here\?/ })).toBeVisible();
});

test('new messages in other chats are signalled', async ({ browser }) => {
  const [uma, vera, will] = await Promise.all([
    signUp(browser, 'uma', PHONE),
    signUp(browser, 'vera'),
    signUp(browser, 'will'),
  ]);
  await openChat(uma, 'will');
  await openChat(vera, 'uma');
  await send(vera, 'Over here');
  await expect(uma).toHaveTitle('(1) AEGIS');
  await expect(uma.getByText('New message from vera')).toBeAttached();
  const back = uma.getByRole('link', { name: 'Back to the chats 1 unread in other chats' });
  await expect(back).toBeVisible();

  // Behind the details, a message in the open chat stays unread.
  await uma.getByRole('link', { name: 'Details' }).click();
  await expect(uma.getByRole('heading', { name: 'Details' })).toBeFocused();
  await openChat(will, 'uma');
  await send(will, 'Hidden for now');
  await expect(uma).toHaveTitle('(2) AEGIS');
  await uma.getByRole('link', { name: 'Close details' }).click();
  await expect(uma).toHaveTitle('(1) AEGIS');
  await expect(uma.getByRole('heading', { name: 'will', level: 2 })).toBeFocused();
  await back.click();
  await expect(uma.getByRole('link', { name: /will/ })).toBeFocused();
  await uma.getByRole('link', { name: /vera/ }).click();
  await expect(uma).toHaveTitle('AEGIS');
});

test('phones: a tap leaves no hover colour, and no field makes the page zoom in', async ({
  browser,
}) => {
  const page = await signUp(browser, 'tapper', PHONE);
  /** iPhones zoom into fields with text below 16 pixels. */
  const smallFields = () =>
    page
      .locator('input:not([type=checkbox], [type=radio], [type=range]), textarea, select')
      .evaluateAll((fields) =>
        fields
          .filter((field) => parseFloat(getComputedStyle(field).fontSize) < 16)
          .map(({ id }) => id),
      );
  expect(await smallFields()).toEqual([]);

  await page.goto('/#security-events');
  await expect(page.getByLabel('Severity')).toBeVisible();
  expect(await smallFields()).toEqual([]);

  if (!isChrome) return; // The others do not pretend to be a phone without a mouse.
  await page.goto('/#settings');
  const button = page.getByRole('button', { name: 'Save profile' });
  const colour = () => button.evaluate((element) => getComputedStyle(element).backgroundColor);
  const before = await colour();
  await button.tap();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.waitForTimeout(300); // Longer than the colour takes to change.
  expect(await button.evaluate((element) => element.matches(':hover'))).toBe(true);
  expect(await colour()).toBe(before);
});

test('phones: Enter starts a new line, and an open chat shows that it is offline', async ({
  browser,
}) => {
  // In WebKit, made-up answers do not reach a page that has the worker for offline use.
  const options = { ...PHONE, serviceWorkers: 'block' } as const;
  const [yara, zoe] = await Promise.all([signUp(browser, 'yara', options), signUp(browser, 'zoe')]);
  await openChat(yara, 'zoe');
  const input = yara.getByLabel('Message to zoe');
  await input.fill('One');
  await input.press('Enter');
  await input.pressSequentially('Two');
  await expect(input).toHaveValue('One\nTwo');
  await expect(yara.getByRole('article')).toHaveCount(0);
  await yara.getByRole('button', { name: 'Send', exact: true }).tap();
  await expect(yara.getByRole('article')).toContainText(ARRIVED);
  await zoe.getByRole('link', { name: /yara/ }).click();

  yara.removeAllListeners('console');
  await yara.route('**/api/**', (route) => route.abort());
  await yara.goto('/#/zoe');
  await yara.reload();
  await expect(yara.locator('.connection-pill')).toContainText('Offline');
  await expect(yara.locator('.connection-pill p')).toBeVisible();
  await input.fill('Later');
  await yara.getByRole('button', { name: 'Send', exact: true }).tap();
  await expect(message(yara, 'Later')).toContainText('Waiting for a connection');
  await yara.unroute('**/api/**');
  await expect(message(yara, 'Later')).toContainText(ARRIVED, { timeout: 15_000 });
  await expect(yara.locator('.connection-pill p')).toHaveCount(0);
});

test('a browser that cannot store anything gets an explanation', async ({ browser }) => {
  const page = await signUp(browser, 'nora');
  page.removeAllListeners('console');
  await page.addInitScript(() => {
    // Not on indexedDB itself, because Safari may forget what is set there.
    IDBFactory.prototype.open = () => {
      throw new DOMException('No storage', 'InvalidStateError');
    };
  });
  await page.reload();
  await expect(page.getByRole('heading')).toHaveText('The app could not continue');
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
});

test('an account that the server does not know leads to the settings', async ({ browser }) => {
  // In WebKit, made-up answers do not reach a page that has the worker for offline use.
  const page = await signUp(browser, 'kira', { serviceWorkers: 'block' });
  page.removeAllListeners('console');
  await page.route('**/api/login/challenge', (route) =>
    route.fulfill({ status: 200, json: { challenge: btoa('x'.repeat(32)) } }),
  );
  await page.route('**/api/login', (route) =>
    route.fulfill({ status: 401, json: { error: 'login_failed' } }),
  );
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('The server does not know this account');
  await page.getByRole('link', { name: 'delete the account in the settings' }).click();
  await expect(page.getByRole('button', { name: 'Delete account' })).toBeVisible();
});

test('the time in a message neither covers the text nor gets a line of its own', async ({
  browser,
}) => {
  const page = await signUp(browser, 'ines', PHONE);
  await page.goto('/#/nobody_here');
  const input = page.getByLabel('Message to nobody_here');
  const texts = ['Hi', 'x'.repeat(90), 'שלום '.repeat(12).trim()];
  for (let words = 3; words < 12; words++) texts.push('word '.repeat(words).trim());
  for (const [index, text] of texts.entries()) {
    await input.fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('article')).toHaveCount(index + 1);
  }
  await expect(page.getByText('Not sent', { exact: true })).toHaveCount(texts.length);
  const problems = await page.getByRole('article').evaluateAll((articles) =>
    articles.flatMap((article) => {
      const text = article.querySelector('.message-text');
      const meta = article.querySelector('.message-meta')?.getBoundingClientRect();
      if (!text || !meta) return ['Something is missing'];
      const range = document.createRange();
      range.selectNodeContents(text);
      const lastLine = [...range.getClientRects()].at(-1);
      if (!lastLine) return ['There is no text'];
      const isBeside = lastLine.right <= meta.left || lastLine.left >= meta.right;
      const isBelow = meta.top >= lastLine.bottom;
      // One very long word, such as a link, cannot make room for the time.
      const isOneWord = !text.textContent.includes(' ');
      if (isBelow)
        return isOneWord && text.textContent.length > 20 ? [] : [`Own line: ${text.textContent}`];
      return isBeside ? [] : [`Covered: ${text.textContent}`];
    }),
  );
  expect(problems).toEqual([]);

  const newest = await page.getByRole('article').last().boundingBox();
  const box = await input.boundingBox();
  expect((box?.y ?? 0) - (newest?.y ?? 0) - (newest?.height ?? 0)).toBeLessThan(60);
});

test('usernames of 32 letters cover nothing and never widen the page', async ({ browser }) => {
  const [us, peer] = ['w'.repeat(32), 'm'.repeat(32)];
  const [page] = await Promise.all([signUp(browser, us), signUp(browser, peer)]);
  // This click fails if anything lies over the button.
  await openChat(page, peer);
  await send(page, 'Hello');
  await expect(message(page, 'Hello')).toContainText(ARRIVED);
  await page.setViewportSize({ width: 320, height: 640 });
  await check(page, 'conversation');
  const title = await page.getByRole('heading', { name: peer, level: 2 }).boundingBox();
  expect(title?.height).toBeLessThan(40);
  await page.getByRole('button', { name: 'Check safety number' }).click();
  await check(page, 'safety number');
  const overflow = await page
    .getByRole('dialog')
    .evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('changes that cannot be stored are reported, and nothing is lost', async ({ browser }) => {
  const [hugo] = await Promise.all([signUp(browser, 'hugo'), signUp(browser, 'iris')]);
  await openChat(hugo, 'iris');
  await send(hugo, 'Stay');
  await expect(message(hugo, 'Stay')).toContainText(ARRIVED);
  hugo.removeAllListeners('console');
  // What a full disk does. Reloading the page repairs it.
  const fillDisk = () =>
    hugo.evaluate(() => {
      const fail = () => {
        throw new DOMException('Disk full', 'QuotaExceededError');
      };
      Object.assign(IDBObjectStore.prototype, { put: fail, delete: fail });
    });
  const failure = hugo.getByText('That could not be saved in this browser');

  await fillDisk();
  await hugo.getByRole('button', { name: 'Check safety number' }).click();
  await hugo.getByRole('button', { name: 'Mark as verified' }).click();
  await expect(failure).toBeVisible();
  await expect(hugo.getByRole('button', { name: 'Check safety number' })).toBeVisible();
  await hugo.getByRole('button', { name: 'Dismiss' }).click();
  await expect(failure).toHaveCount(0);

  await hugo.getByRole('main').getByRole('link', { name: 'Details' }).click();
  const remove = async () => {
    await hugo.getByRole('button', { name: 'Delete chat' }).click();
    await hugo.getByRole('dialog').getByRole('button', { name: 'Delete chat' }).click();
  };
  await remove();
  await expect(failure).toBeVisible();
  await expect(message(hugo, 'Stay')).toBeVisible();

  await hugo.reload();
  await remove();
  await expect(failure).toHaveCount(0);
  await expect(hugo.getByRole('link', { name: /iris/ })).toHaveCount(0);
  await expect(hugo.getByRole('navigation', { name: 'Conversations' })).toBeFocused();

  // The app logs in again, and a search in that moment can still use the old login.
  await expect(hugo.getByRole('status')).toHaveText('Connected');
  // If the browser cannot delete its part, that can be repeated, although the server is done.
  await openChat(hugo, 'iris');
  await send(hugo, 'Still here');
  await expect(message(hugo, 'Still here')).toContainText(ARRIVED);
  await hugo.getByRole('link', { name: 'Settings' }).click();
  await hugo.evaluate(() => {
    IDBFactory.prototype.deleteDatabase = () => {
      throw new DOMException('Disk error', 'UnknownError');
    };
  });
  await hugo.getByRole('button', { name: 'Delete account' }).click();
  await hugo.getByRole('button', { name: 'Delete keys and messages' }).click();
  await expect(hugo.getByRole('heading', { name: 'The app could not continue' })).toBeVisible();
  await hugo.getByRole('button', { name: 'Reload' }).click();
  await expect(hugo.getByRole('status')).toHaveText('The server does not know this account');
  await expect(hugo.getByRole('link', { name: /Still here/ })).toBeVisible();
  await hugo.getByRole('link', { name: 'Settings', exact: true }).click();
  await hugo.getByRole('button', { name: 'Delete account' }).click();
  await hugo.getByRole('button', { name: 'Delete keys and messages' }).click();
  await expect(hugo.getByLabel('Choose a username')).toBeVisible();
});

test('narrow windows: going back leads to where it started', async ({ browser }) => {
  const [mia, noa] = await Promise.all([
    signUp(browser, 'nav_mia', { viewport: { width: 700, height: 560 } }),
    signUp(browser, 'nav_noa'),
  ]);
  await openChat(noa, 'nav_mia');
  for (let index = 10; index < 35; index++) await send(noa, `Line ${String(index)}`);
  await mia.getByRole('link', { name: /nav_noa/ }).click();
  // Each is saved safely, one by one.
  await expect(message(mia, 'Line 34')).toBeVisible({ timeout: 30_000 });

  // The same place, also if a message arrived in the meantime.
  await mia.locator('.scroller').evaluate((scroller) => {
    scroller.scrollTop = -300;
  });
  const place = () =>
    message(mia, 'Line 22').evaluate((one) => Math.round(one.getBoundingClientRect().top));
  const before = await place();
  for (const text of ['', 'Line 35']) {
    await mia.getByRole('main').getByRole('link', { name: 'Details' }).click();
    await expect(mia.getByRole('heading', { name: 'Details' })).toBeFocused();
    if (text) {
      await send(noa, text);
      await expect(mia.locator('.message', { hasText: text })).toHaveCount(1);
    }
    await mia.getByRole('link', { name: 'Close details' }).click();
    await expect(message(mia, 'Line 22')).toBeVisible();
    expect(Math.abs((await place()) - before), text || 'nothing new').toBeLessThanOrEqual(2);
  }

  await mia.getByRole('link', { name: 'Back to the chats' }).click();
  await expect(mia.getByRole('link', { name: /nav_noa/ })).toBeFocused();
  const newGroup = mia.locator('#open-new-group');
  if (!(await newGroup.isVisible()))
    await mia.getByRole('button', { name: 'New chat or group' }).click();
  for (const name of [/^Settings/, /^Security/, /^Contacts/, /^New group/]) {
    const link = mia.locator('.sidebar').getByRole('link', { name });
    await link.press('Enter');
    await expect(mia.getByRole('heading', { level: 2 })).toBeFocused();
    await mia.getByRole('link', { name: 'Back to the chats' }).press('Enter');
    await expect(link).toBeFocused();
  }

  // From one page to the next, the focus goes there and not back.
  await mia.setViewportSize({ width: 1100, height: 560 });
  await mia.getByRole('link', { name: 'Settings', exact: true }).click();
  await mia.getByRole('link', { name: 'Privacy' }).click();
  await expect(mia.getByRole('heading', { name: 'Settings', level: 2 })).toBeFocused();
  await mia.getByRole('link', { name: 'Open security' }).click();
  await expect(mia.getByRole('heading', { name: 'Security', level: 2 })).toBeFocused();
  // Panels stand beside each other, so the right one is marked.
  const panel = mia.locator('.panel', { has: mia.locator('#backup-title') });
  await expect(panel).toHaveCSS('outline-style', 'none');
  await mia.getByRole('button', { name: 'Go to backup' }).click();
  await expect(panel).toHaveCSS('outline-style', 'solid');
});

test('chats that cannot be read are reported instead of loading forever', async ({ browser }) => {
  const page = await signUp(browser, 'jule');
  page.removeAllListeners('console');
  page.removeAllListeners('pageerror');
  await page.addInitScript(() => {
    IDBObjectStore.prototype.getAll = () => {
      throw new DOMException('Broken', 'UnknownError');
    };
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'The app could not continue' })).toBeVisible();
});

test('phones: a message behind the details is announced', async ({ browser }) => {
  const [lars, mona] = await Promise.all([signUp(browser, 'lars', PHONE), signUp(browser, 'mona')]);
  await openChat(lars, 'mona');
  await lars.getByRole('link', { name: 'Details' }).click();
  await openChat(mona, 'lars');
  await send(mona, 'Hello behind there');
  await expect(lars.getByText('New message from mona')).toBeAttached();
});

test('a browser that blocks all storage gets an explanation, not a blank page', async ({
  browser,
}) => {
  const page = await (await browser.newContext()).newPage();
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get: () => {
        throw new DOMException('Denied', 'SecurityError');
      },
    });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'The app could not continue' })).toBeVisible();
});

test('a page that is too old asks for a reload, and nothing that waits is lost', async ({
  browser,
}) => {
  const ann = await signUp(browser, 'old_ann');
  const ben = await signUp(browser, 'old_ben');
  await openChat(ann, 'old_ben');
  await send(ann, 'Before the update');
  await expect(message(ann, 'Before the update')).toContainText(ARRIVED);

  // From now on the server says what it would say after an update.
  let isUpdated = true;
  await ann.routeWebSocket(/\/ws\?app=\d+$/, (socket) => {
    if (!isUpdated) socket.connectToServer();
    // A real one is open first. This one would close before that.
    else setTimeout(() => void socket.close({ code: 4002, reason: 'Outdated' }), 100);
  });
  await ann.reload();
  const notice = ann.getByRole('alert').filter({ hasText: 'new version of the app' });
  await expect(notice).toBeVisible();
  await send(ann, 'Written while outdated');
  await expect(message(ann, 'Written while outdated')).toBeVisible();
  await check(ann, 'outdated page');
  await ann.setViewportSize({ width: 320, height: 640 });
  await check(ann, 'outdated page on a phone');

  isUpdated = false;
  await notice.getByRole('button', { name: 'Reload' }).click();
  await expect(message(ann, 'Written while outdated')).toContainText(ARRIVED);
  await expect(notice).toBeHidden();
  await expect(ben.getByRole('link', { name: /Written while outdated/ })).toBeVisible();
});
