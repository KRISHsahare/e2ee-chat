/** The security page, the lock and backups, as a user meets them. */
import { readFile } from 'node:fs/promises';
import { type Page, expect, test } from '@playwright/test';
import {
  ARRIVED,
  PASSPHRASE,
  check,
  message,
  openChat,
  send,
  setPassphrase,
  signUp,
  unlock,
} from './helpers.ts';

/** Everything the browser has stored, as text. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const [info] = await indexedDB.databases();
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open(info?.name ?? '');
      request.onsuccess = () => {
        resolve(request.result);
      };
    });
    const names = [...db.objectStoreNames];
    const tx = db.transaction(names);
    const all = names.map(
      (name) =>
        new Promise((resolve) => {
          const request = tx.objectStore(name).getAll();
          request.onsuccess = () => {
            resolve(request.result);
          };
        }),
    );
    const text = JSON.stringify(await Promise.all(all));
    db.close();
    return text;
  });

// Otherwise the pages of all tests stay open until the end, which slows the later ones down.
test.afterEach(({ browser }) => Promise.all(browser.contexts().map((context) => context.close())));

test('a passphrase encrypts the chats, and the app asks for it', async ({ browser }) => {
  const [nora, omar] = await Promise.all([
    signUp(browser, 'sec_nora'),
    signUp(browser, 'sec_omar'),
  ]);
  await openChat(nora, 'sec_omar');
  await send(nora, 'The key is under the blue pot');
  await expect(message(nora, 'blue pot')).toContainText(ARRIVED);
  expect(await stored(nora)).toContain('blue pot');

  await nora.getByRole('link', { name: 'Security' }).click();
  await nora.getByRole('button', { name: 'Set a passphrase' }).click();
  await nora.getByLabel('New passphrase', { exact: true }).fill('short');
  await nora.getByRole('button', { name: 'Encrypt my data' }).click();
  await expect(nora.getByRole('alert')).toHaveText('Use at least 12 characters.');
  await nora.getByLabel('New passphrase', { exact: true }).fill(PASSPHRASE);
  await nora.getByRole('button', { name: 'Encrypt my data' }).click();
  await expect(nora.getByRole('alert')).toContainText('not the same');
  await setPassphrase(nora);
  await expect(nora.getByText('Your private keys are not.')).toBeVisible();
  await expect(nora.getByRole('heading', { name: 'Passphrase' })).toBeFocused();
  expect(await stored(nora)).not.toContain('blue pot');

  // Locking shows nothing, and messages wait.
  await openChat(nora, 'sec_omar');
  await nora.getByLabel('Message to sec_omar').fill('An unfinished thought');
  await nora.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(nora.getByRole('heading', { name: 'Locked' })).toBeVisible();
  await expect(nora.getByLabel('Passphrase')).toBeFocused();
  await expect(nora.getByText('blue pot')).toHaveCount(0);
  expect(await nora.content()).not.toContain('An unfinished thought');
  expect(await stored(nora)).not.toContain('An unfinished thought');
  await openChat(omar, 'sec_nora');
  await send(omar, 'Found it');
  await expect(message(omar, 'Found it')).toContainText('Sent');

  await nora.getByLabel('Passphrase').fill('four quiet green kettle');
  await nora.keyboard.press('Enter');
  await expect(nora.getByRole('alert')).toContainText('not the passphrase');
  await nora.reload();
  await unlock(nora);
  await expect(message(nora, 'Found it')).toBeVisible();
  await expect(nora.getByLabel('Message to sec_omar')).toHaveValue('An unfinished thought');
  await nora.getByRole('link', { name: 'Security 1 new' }).click();
  await expect(nora.getByText('A wrong passphrase was entered')).toBeVisible();
  await expect(nora.getByRole('link', { name: 'Security', exact: true })).toBeVisible();

  await nora.getByRole('button', { name: 'Remove passphrase' }).click();
  await nora.getByLabel('Current passphrase').fill('something else');
  await nora.getByRole('button', { name: 'Store without encryption' }).click();
  await expect(nora.getByRole('alert')).toContainText('not your current passphrase');
  await nora.getByLabel('Current passphrase').fill(PASSPHRASE);
  await nora.getByRole('button', { name: 'Store without encryption' }).click();
  await expect(nora.getByRole('button', { name: 'Set a passphrase' })).toBeVisible();
  await nora.reload();
  await expect(nora.getByRole('status')).toHaveText('Connected');
});

test('the app locks itself, and another tab asks for the passphrase too', async ({ browser }) => {
  const page = await signUp(browser, 'sec_pia');
  await page.clock.install();
  await page.goto('/#security');
  await page.reload();
  await page.getByRole('button', { name: 'Set a passphrase' }).click();
  await setPassphrase(page);
  await page.clock.fastForward('14:00');
  await page.keyboard.press('Shift');
  await page.clock.fastForward('14:00');
  await page.mouse.move(40, 40);
  await page.mouse.move(50, 50);
  await page.clock.fastForward('14:00');
  // Safari also reports a mouse that lies still, whenever the page moves below it.
  await page.mouse.move(50, 50);
  await expect(page.getByRole('button', { name: 'Lock now' })).toBeVisible();
  await page.clock.fastForward('02:00');
  await expect(page.getByRole('heading', { name: 'Locked' })).toBeVisible();

  // The locked tab gives the account up like an open one, and gets it back.
  const other = await page.context().newPage();
  await other.goto('/');
  await other.getByRole('button', { name: 'Use it here' }).click();
  await unlock(other);
  await expect(page.getByText('open in another tab')).toBeVisible();
  await page.getByRole('button', { name: 'Use it here' }).click();
  await expect(page.getByLabel('Passphrase')).toBeVisible();

  // Without the passphrase, the account can still be deleted.
  await page.getByText('I forgot the passphrase').click();
  await page.getByRole('button', { name: 'Delete account' }).click();
  await page.getByRole('button', { name: 'Delete keys and messages' }).click();
  await expect(page.getByLabel('Choose a username')).toBeVisible();
  await page.getByLabel('Choose a username').fill('sec_pia');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveText(/sec_pia is taken/);
});

test('a backup brings the chats into a new account', async ({ browser }) => {
  const [quin, rita] = await Promise.all([
    signUp(browser, 'sec_quin'),
    signUp(browser, 'sec_rita'),
  ]);
  await openChat(quin, 'sec_rita');
  await send(quin, 'Remember this one');
  await expect(message(quin, 'Remember this one')).toContainText(ARRIVED);
  await quin.getByRole('link', { name: 'Security' }).click();
  await quin.getByRole('button', { name: 'Make a backup' }).click();
  await expect(quin.getByRole('heading', { name: 'Your recovery code' })).toBeFocused();
  const code = await quin.locator('.recovery-code').innerText();
  const [download] = await Promise.all([
    quin.waitForEvent('download'),
    quin.getByRole('link', { name: 'Download the file' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^aegis-backup-\d{4}-\d\d-\d\d\.aegis$/);
  const file = await download.path();
  await quin.getByLabel('I have the file and the code').check();
  await quin.getByRole('button', { name: 'Done' }).click();
  await expect(quin.getByText(code.slice(0, 4))).toHaveCount(0);
  await expect(quin.getByRole('heading', { name: 'Backup' })).toBeFocused();

  const sam = await signUp(browser, 'sec_sam');
  await sam.goto('/#security');
  await sam.getByRole('button', { name: 'Restore a backup' }).click();
  await sam.getByLabel('Backup file').setInputFiles(file);
  await sam.getByLabel('Recovery code').fill('0000-0000');
  await sam.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(sam.getByRole('alert')).toContainText('does not fit this file');
  await sam.getByLabel('Recovery code').fill(code.toLowerCase());
  await sam.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(sam.getByText('Restored 1 chat with 1 message.')).toBeVisible();
  await sam.getByRole('link', { name: /Remember this one/ }).click();
  await send(sam, 'It is me, with a new name');
  await expect(rita.getByRole('link', { name: /with a new name/ })).toBeVisible();
});

test('safety numbers can be compared by pasting them', async ({ browser }) => {
  const [tara, udo] = await Promise.all([signUp(browser, 'sec_tara'), signUp(browser, 'sec_udo')]);
  await openChat(tara, 'sec_udo');
  await send(tara, 'Hi Udo');
  await expect(message(tara, 'Hi Udo')).toContainText(ARRIVED);
  await udo.getByRole('link', { name: /sec_tara/ }).click();
  await udo.getByRole('button', { name: 'Check safety number' }).click();
  const number = await udo.locator('.digits').innerText();

  await tara.getByRole('button', { name: 'Check safety number' }).click();
  const dialog = tara.getByRole('dialog');
  const compare = async (typed: string) => {
    await dialog.getByLabel('Or enter the number from sec_udo').fill(typed);
    await dialog.getByRole('button', { name: 'Compare' }).click();
  };
  await compare('12345');
  await expect(dialog.getByRole('alert')).toContainText('not a whole safety number');
  await compare(number.replace(/^\d/, (digit) => String((Number(digit) + 1) % 10)));
  await expect(dialog.getByRole('alert')).toContainText('numbers are different');
  await compare(number);
  await expect(dialog.getByRole('alert')).toHaveText('The numbers are the same.');
  await dialog.getByRole('button', { name: 'Close' }).click();
  const verified = tara.getByRole('button', { name: 'Verified' });
  await expect(verified).toBeVisible();

  // Only the moment when it was saved fades in. Undoing it, and opening the chat, do not.
  const fades = await tara.evaluateHandle(async () => {
    await Promise.allSettled(document.getAnimations().map(({ finished }) => finished)); // The first
    const seen: unknown[] = [];
    // In a frame, so that also a short animation is seen once.
    const known = new Set<Animation>();
    const look = () => {
      for (const one of document
        .querySelector('.safety-button')
        ?.getAnimations({ subtree: true }) ?? []) {
        const { target } = one.effect as KeyframeEffect;
        if (known.has(one) || one instanceof CSSTransition) continue;
        known.add(one);
        seen.push(target?.textContent);
      }
      requestAnimationFrame(look);
    };
    look();
    return seen;
  });
  const next = async () => {
    await tara.waitForTimeout(100); // The last frames have to be looked at too.
    return fades.evaluate((seen) => seen.splice(0));
  };
  await tara.getByRole('link', { name: 'Details' }).click();
  await tara.getByRole('button', { name: 'Undo verification' }).click();
  const check = tara.getByRole('button', { name: 'Check safety number' });
  await expect(check).toBeVisible();
  expect(await next()).toEqual([]);
  await check.click();
  await dialog.getByRole('button', { name: 'Mark as verified' }).click();
  await expect(verified).toBeVisible();
  expect(await next()).toEqual(['', 'Verified']);
  await tara.getByRole('link', { name: /^Security/ }).click();
  await tara.goBack();
  await expect(verified).toBeVisible();
  expect(await next()).toEqual([]);

  await tara.getByRole('link', { name: /^Security/ }).click();
  await expect(tara.getByRole('region', { name: 'Your contacts’ keys' })).toContainText(
    'Compared by you',
  );
  await expect(tara.getByRole('main')).toContainText('The safety number of sec_udo is different');
});

test('a login that is not ours is reported and can be ended', async ({ browser }) => {
  // In WebKit, made-up answers do not reach a page that has the worker for offline use.
  const page = await signUp(browser, 'sec_vera', { serviceWorkers: 'block' });
  const now = Date.now();
  const login = { createdAt: now, lastUsedAt: now, isCurrent: false, isConnected: true };
  const logins = [
    { ...login, id: 'a'.repeat(32), isCurrent: true },
    { ...login, id: 'b'.repeat(32) },
  ];
  let answer = Promise.resolve(500);
  await page.route('**/api/sessions**', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { sessions: logins } });
    const status = await answer;
    if (status === 204) logins.pop();
    return route.fulfill({ status });
  });
  await page.reload();
  await page.getByRole('button', { name: /another login/ }).click();
  const list = page.getByRole('region', { name: 'Logins' });
  await expect(list).toContainText('Another login');
  page.removeAllListeners('console'); // The first try fails.
  await list.getByRole('button', { name: 'End' }).click();
  await expect(list.getByRole('alert')).toContainText('may still be active');
  await expect(list).toContainText('Another login');
  let finish: (status: number) => void = () => undefined;
  answer = new Promise((resolve) => (finish = resolve));
  await list.getByRole('button', { name: 'End' }).click();
  await expect(list.getByRole('button', { name: 'Ending' })).toBeVisible();
  await expect(list.getByRole('alert')).toHaveCount(0);
  await expect(list.getByRole('status')).toHaveCount(0);
  finish(204);
  await expect(list.getByText('Another login')).toHaveCount(0);
  await expect(list.getByRole('status')).toHaveText('The server says that this login has ended.');
  await expect(list.getByRole('heading', { name: 'Logins' })).toBeFocused();
  await expect(page.getByRole('region', { name: 'What happened' })).toContainText(
    'There is another login to your account',
  );
});

test('a second security warning does not hide the first', async ({ browser }) => {
  // Without the worker, for the same reason as above.
  const page = await signUp(browser, 'sec_wanda', { serviceWorkers: 'block' });
  // Someone logged in as this user, and replaced the keys on the server.
  const login = { id: 'a'.repeat(32), createdAt: 0, lastUsedAt: 0, isCurrent: false };
  const sessions = [{ ...login, isConnected: true }];
  await page.route('**/api/sessions**', (route) => route.fulfill({ json: { sessions } }));
  await page.route('**/api/users/sec_wanda/identity', (route) => route.fulfill({ json: {} }));
  await page.reload();
  await page.getByRole('button', { name: /^2 security warnings/ }).click({ timeout: 10_000 });
  const events = page.getByRole('region', { name: 'What happened' });
  await expect(events).toContainText('There is another login to your account');
  await expect(events).toContainText('The server has other keys for your account');
});

test('an account is only deleted here if the server deleted it, or the user insists', async ({
  browser,
}) => {
  const page = await signUp(browser, 'sec_will');
  await page.goto('/#settings');
  await page.route('**/api/**', (route) => route.abort());
  page.removeAllListeners('console');
  await page.getByRole('button', { name: 'Delete account' }).click();
  await page.getByRole('button', { name: 'Delete keys and messages' }).click();
  await expect(page.getByRole('alert')).toContainText('your data is still in this browser');
  await page.getByRole('button', { name: 'Delete from this browser only' }).click();
  await expect(page.getByLabel('Choose a username')).toBeVisible();
});

test('events can be filtered, and lead to the contact', async ({ browser }) => {
  const [xena, yuri] = await Promise.all([
    signUp(browser, 'sec_xena'),
    signUp(browser, 'sec_yuri'),
  ]);
  await openChat(xena, 'sec_yuri');
  await send(xena, 'A very private text');
  await expect(message(xena, 'private text')).toContainText(ARRIVED);
  await yuri.goto('/#security');
  await yuri.getByRole('button', { name: 'Set a passphrase' }).click();
  await setPassphrase(yuri);
  const main = yuri.getByRole('main');
  // The other page starts at its top, wherever the last one was.
  await main.evaluate((element) => {
    element.scrollTo(0, 500);
  });
  await main.getByRole('link', { name: 'Events', exact: true }).click();
  await expect(yuri.getByRole('heading', { name: 'Security', exact: true })).toBeFocused();
  expect(await main.evaluate(({ scrollTop }) => scrollTop)).toBe(0);
  const started = main.getByText('A new encrypted session with sec_xena');
  const passphrase = main.getByText('You set a passphrase');
  await expect(started).toBeVisible();
  await expect(passphrase).toBeVisible();
  await expect(main).not.toContainText('private text');

  await main.getByLabel('Contact').selectOption('sec_xena');
  await expect(passphrase).toHaveCount(0);
  await main.getByLabel('Severity').selectOption('Serious');
  await expect(main.getByRole('status')).toHaveText('0 events');
  await main.getByRole('button', { name: 'Show all events' }).click();
  await expect(passphrase).toBeVisible();
  const days = main.getByRole('group', { name: /last 14 days/ }).getByRole('button');
  await expect(days).toHaveCount(14);
  await days.first().click();
  await expect(main.getByRole('status')).toContainText('0 events on');
  await days.last().click();
  await expect(started).toBeVisible();
  await main.getByRole('link', { name: 'Open sec_xena' }).click();
  await expect(yuri.getByRole('heading', { name: 'sec_xena' }).first()).toBeVisible();
});

test('the overview says what to do, and the report holds no message and no name', async ({
  browser,
}) => {
  const [zoe, abel] = await Promise.all([signUp(browser, 'sec_zoe'), signUp(browser, 'sec_abel')]);
  await openChat(zoe, 'sec_abel');
  await send(zoe, 'A very private text');
  await expect(message(zoe, 'private text')).toContainText(ARRIVED);
  await abel.close();
  await zoe.getByRole('link', { name: 'Security' }).click();
  const advice = zoe.getByRole('region', { name: 'No unresolved warnings' });
  await expect(advice).toContainText('Compare safety numbers with 1 contact');
  await advice.getByRole('button', { name: 'Go to passphrase' }).click();
  await expect(zoe.getByRole('heading', { name: 'Passphrase' })).toBeFocused();
  await zoe.getByRole('button', { name: 'Set a passphrase' }).click();
  await setPassphrase(zoe);
  await expect(advice).not.toContainText('Set a passphrase');

  await zoe.getByRole('link', { name: 'Report', exact: true }).click();
  const report = zoe.getByRole('region', { name: 'Security report' });
  const [download] = await Promise.all([
    zoe.waitForEvent('download'),
    report.getByRole('link', { name: 'Download the report' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^aegis-security-report-\d{4}-\d\d-\d\d\.txt$/);
  const text = await readFile(await download.path(), 'utf8');
  expect(text).toContain('Not compared: contact 1.');
  expect(text).not.toMatch(/sec_abel|private text/);
  await report.getByLabel(/Include the names/).check();
  await expect(report).toContainText('Not compared: sec_abel.');

  // With a passphrase, a backup asks for it again.
  await zoe.getByRole('link', { name: 'Overview' }).click();
  await zoe.getByRole('button', { name: 'Make a backup' }).click();
  await zoe.getByLabel('Your passphrase').fill('not this one at all');
  await zoe.getByRole('button', { name: 'Encrypt the backup' }).click();
  await expect(zoe.getByRole('alert').filter({ hasText: 'not your passphrase' })).toBeVisible();
  await zoe.getByLabel('Your passphrase').fill(PASSPHRASE);
  await zoe.getByRole('button', { name: 'Encrypt the backup' }).click();
  await expect(zoe.getByRole('heading', { name: 'Your recovery code' })).toBeFocused();
});

test('all security pages are accessible, also on a phone', async ({ browser }) => {
  const page = await signUp(browser, 'sec_bea');
  for (const size of [
    { width: 320, height: 640 },
    { width: 1280, height: 900 },
  ]) {
    await page.setViewportSize(size);
    for (const hash of ['security', 'security-events', 'security-report']) {
      await page.goto(`/#${hash}`);
      await expect(page.getByText('Loading', { exact: true })).toHaveCount(0);
      await check(page, `${hash}, ${String(size.width)} wide`);
    }
  }
});

test('no button on the security page moves because something happened', async ({ browser }) => {
  const [page, dora, emil] = await Promise.all([
    signUp(browser, 'sec_cleo', { viewport: { width: 1440, height: 900 } }),
    signUp(browser, 'sec_dora'),
    signUp(browser, 'sec_emil'),
  ]);
  // The first contact adds a piece of advice above the panels. Later ones only change its number.
  await openChat(emil, 'sec_cleo');
  await send(emil, 'Hello');
  await expect(message(emil, 'Hello')).toContainText(ARRIVED);
  await page.goto('/#security');
  const places = () =>
    page.locator('.panels button').evaluateAll((all) =>
      all.map((one) => {
        const { x, y } = one.getBoundingClientRect();
        return `${one.textContent}: ${String(x)}, ${String(y)}`;
      }),
    );
  const events = page.getByRole('region', { name: 'What happened' });
  await expect(events).toBeVisible();
  // Before that it says "Checking", which is shorter.
  await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
  const before = await places();
  const count = await events.getByRole('listitem').count();
  await openChat(dora, 'sec_cleo');
  await send(dora, 'Hello');
  await expect.poll(() => events.getByRole('listitem').count()).toBeGreaterThan(count);
  expect(await places()).toEqual(before);
});
