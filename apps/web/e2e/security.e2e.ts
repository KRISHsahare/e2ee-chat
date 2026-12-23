/** The security page, the lock and backups, as a user meets them. */
import { type Page, expect, test } from '@playwright/test';
import {
  ARRIVED,
  PASSPHRASE,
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
  expect(await stored(nora)).not.toContain('blue pot');

  // Locking shows nothing, and messages wait.
  await openChat(nora, 'sec_omar');
  await nora.getByLabel('Message to sec_omar').fill('An unfinished thought');
  await nora.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(nora.getByRole('heading', { name: 'Locked' })).toBeVisible();
  await expect(nora.getByLabel('Passphrase')).toBeFocused();
  await expect(nora.getByText('blue pot')).toHaveCount(0);
  await openChat(omar, 'sec_nora');
  await send(omar, 'Found it');
  await expect(message(omar, 'Found it')).toContainText('Sent');

  await nora.getByLabel('Passphrase').fill('four quiet green kettle');
  await nora.keyboard.press('Enter');
  await expect(nora.getByRole('alert')).toContainText('not the passphrase');
  await nora.reload();
  await unlock(nora);
  await expect(message(nora, 'Found it')).toBeVisible();
  await expect(nora.getByLabel('Message to sec_omar')).toHaveValue('');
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
  await expect(page.getByRole('button', { name: 'Lock now' })).toBeVisible();
  await page.clock.fastForward('02:00');
  await expect(page.getByRole('heading', { name: 'Locked' })).toBeVisible();

  // The locked tab gives the account up like an open one, and gets it back.
  const other = await page.context().newPage();
  await other.goto('/');
  await other.getByRole('button', { name: 'Use this tab' }).click();
  await unlock(other);
  await expect(page.getByText('open in another tab')).toBeVisible();
  await page.getByRole('button', { name: 'Use this tab' }).click();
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
  await expect(tara.getByRole('button', { name: 'Verified' })).toBeVisible();
  await tara.getByRole('link', { name: /^Security/ }).click();
  await expect(tara.getByRole('region', { name: 'Your contacts’ keys' })).toContainText(
    'Compared by you',
  );
  await expect(tara.getByRole('main')).toContainText('The safety number of sec_udo is different');
});

test('a login that is not ours is reported and can be ended', async ({ browser }) => {
  const page = await signUp(browser, 'sec_vera');
  const now = Date.now();
  const login = { createdAt: now, lastUsedAt: now, isCurrent: false, isConnected: true };
  const logins = [
    { ...login, id: 'a'.repeat(32), isCurrent: true },
    { ...login, id: 'b'.repeat(32) },
  ];
  await page.route('**/api/sessions**', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { sessions: logins } });
    logins.pop();
    return route.fulfill({ status: 204 });
  });
  await page.reload();
  await page.getByRole('button', { name: /another login/ }).click();
  const list = page.getByRole('region', { name: 'Logins' });
  await expect(list).toContainText('Another login');
  await list.getByRole('button', { name: 'End' }).click();
  await expect(list.getByText('Another login')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'What happened' })).toContainText(
    'There is another login to your account',
  );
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
