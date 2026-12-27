/** Text and files that were not sent yet, and data that this page cannot use. */
import { expect, test } from '@playwright/test';
import { PASSPHRASE, check, openChat, send, setPassphrase, signUp, unlock } from './helpers.ts';

test('unsent text is there after a reload and after locking', async ({ browser }) => {
  const [ada, bea] = await Promise.all([signUp(browser, 'dr_ada'), signUp(browser, 'dr_bea')]);
  await openChat(ada, 'dr_bea');
  const input = ada.getByLabel('Message to dr_bea');
  const list = ada.getByRole('navigation', { name: 'Conversations' });
  const chat = list.getByRole('link', { name: /dr_bea/ });
  await send(ada, 'Hello');
  await input.fill('Half a sentence');
  // Longer than the app waits before it saves.
  await ada.waitForTimeout(1000);
  await ada.reload();
  await expect(input).toHaveValue('Half a sentence');
  // Firefox reports an error if a page ends a connection that is still being made.
  await expect(ada.getByRole('status')).toHaveText('Connected', { timeout: 15_000 });

  await ada.getByRole('link', { name: 'Security', exact: true }).click();
  await ada.getByRole('button', { name: 'Set a passphrase' }).click();
  await setPassphrase(ada);
  await ada.getByRole('button', { name: 'Lock now' }).click();
  await expect(ada.getByLabel('Passphrase')).toBeVisible();
  expect(await ada.content()).not.toContain('Half a sentence');
  await unlock(ada);
  await chat.click();
  await expect(input).toHaveValue('Half a sentence');

  await input.press('Enter');
  await expect(bea.getByRole('link', { name: /Half a sentence/ })).toBeVisible();
  await ada.reload();
  await ada.getByLabel('Passphrase').fill(PASSPHRASE);
  await ada.getByRole('button', { name: 'Unlock' }).click();
  await chat.click();
  await expect(input).toHaveValue('');
});

test('a file that does not fit is refused before anything is stored', async ({ browser }) => {
  const [cid] = await Promise.all([signUp(browser, 'dr_cid'), signUp(browser, 'dr_dot')]);
  await openChat(cid, 'dr_dot');
  await cid.evaluate(() => {
    StorageManager.prototype.estimate = () => Promise.resolve({ quota: 5_000_500, usage: 5e6 });
  });
  const file = { name: 'big.txt', mimeType: 'text/plain', buffer: Buffer.alloc(2000, 'a') };
  await cid.getByLabel('Files to send').setInputFiles(file);
  await cid.getByRole('button', { name: 'Send 1 file' }).click();
  await expect(cid.getByText('There is not enough space in this browser for this.')).toBeVisible();
  await expect(cid.getByRole('article')).toHaveCount(0);

  await cid.getByRole('link', { name: 'Settings', exact: true }).click();
  await cid.getByRole('link', { name: 'Privacy', exact: true }).click();
  await expect(cid.getByText('AEGIS uses about 5.0 MB in this browser.')).toBeVisible();
  await check(cid, 'storage in the settings');
});

test('an old page does not blame the disk for newer data', async ({ browser }) => {
  const eva = await signUp(browser, 'dr_eva');
  eva.removeAllListeners('console');
  await eva.goto('/favicon.svg'); // Closes the app, but stays on its address.
  await eva.evaluate(async () => {
    const [info] = await indexedDB.databases();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(info?.name ?? '', (info?.version ?? 0) + 1);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => {
        reject(new Error('The database did not open'));
      };
    });
  });
  await eva.goto('/');
  await expect(eva.getByRole('heading')).toHaveText('This page is too old');
  await expect(eva.getByText('opened with a newer version of AEGIS')).toBeVisible();
  await expect(eva.getByRole('button', { name: 'Reload' })).toBeVisible();
  await check(eva, 'newer data');
});
