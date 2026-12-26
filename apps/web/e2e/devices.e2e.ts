/** One account on several browsers: chats, groups, removal and recovery. */
import { readFile } from 'node:fs/promises';
import { type Page, expect, test } from '@playwright/test';
import { LINKING_ENV } from '../playwright.config.ts';
import {
  ARRIVED,
  PASSPHRASE,
  PHONE,
  act,
  befriend,
  check,
  linkBrowser,
  message,
  newBrowser,
  send,
  setPassphrase,
  signUp,
  unlock,
} from './helpers.ts';

test.use({ baseURL: `http://localhost:${LINKING_ENV.SERVER_PORT}`, actionTimeout: 10_000 });
// These tests open many browsers. Without this they would keep running after their test.
test.afterEach(async ({ browser }) => {
  await Promise.all(browser.contexts().map((context) => context.close()));
});
test.setTimeout(60_000);

const toChat = (page: Page, name: string) => page.locator(`#conversation-${name}`).click();
const toSecurity = (page: Page) =>
  page.getByRole('link', { name: 'Security', exact: true }).click();

test('chats go on in every browser, with the earlier ones if the user wants that', async ({
  browser,
}) => {
  const [first, friend] = [await signUp(browser, 'dev_ann'), await signUp(browser, 'dev_ben')];
  await befriend(first, friend, ['dev_ann', 'dev_ben']);
  await send(first, 'from before');
  await expect(message(friend, 'from before')).toBeVisible();
  const second = await linkBrowser(first, { withChats: true });
  await toChat(second, 'dev_ben');
  await expect(message(second, 'from before')).toBeVisible();
  await check(second, 'an earlier chat');

  await send(second, 'from the second');
  await expect(message(friend, 'from the second')).toBeVisible();
  await expect(message(second, 'from the second')).toContainText(ARRIVED);
  await send(friend, 'to both');
  await expect(message(second, 'to both')).toBeVisible();
  await toChat(first, 'dev_ben');
  await expect(message(first, 'from the second')).toBeVisible();
  await expect(message(first, 'to both')).toBeVisible();
  // The friend hears of the new device, and the number is the same everywhere.
  await expect(friend.getByText('dev_ann linked another device')).toBeVisible();
  await check(friend, 'the note about a new device');
  const numbers = [];
  for (const page of [first, second, friend]) {
    await page.locator('.safety-button').click();
    numbers.push(await page.locator('dialog[open] .digits').innerText());
    await page.keyboard.press('Escape');
  }
  expect(new Set(numbers).size).toBe(1);

  await act(second, 'from the second', 'Edit');
  await second.keyboard.press('End');
  await second.keyboard.type(', changed');
  await second.keyboard.press('Enter');
  for (const page of [first, friend]) {
    await expect(message(page, 'from the second, changed')).toBeVisible();
  }
  await second.reload();
  await expect(message(second, 'to both')).toBeVisible();
});

test('without the earlier chats, the contacts are still there', async ({ browser }) => {
  const [first, friend] = [await signUp(browser, 'dev_cat'), await signUp(browser, 'dev_dan')];
  await befriend(first, friend, ['dev_cat', 'dev_dan']);
  await send(friend, 'only on the first');
  await expect(message(first, 'only on the first')).toBeVisible();
  const second = await linkBrowser(first, { ...PHONE, colorScheme: 'dark' });
  await expect(second.locator('#conversation-dev_dan')).toHaveCount(0);
  await second.getByRole('link', { name: 'Contacts' }).click();
  await expect(second.getByRole('link', { name: /dev_dan/ })).toBeVisible();

  // What comes while it is away waits for it, and what is read elsewhere is not new any more.
  await second.context().setOffline(true);
  await toChat(first, 'dev_dan');
  await send(friend, 'while you were away');
  await expect(message(first, 'while you were away')).toBeVisible();
  await expect(message(friend, 'while you were away')).toContainText('Read');
  await second.context().setOffline(false);
  await second.goto('/');
  await toChat(second, 'dev_dan');
  await expect(message(second, 'while you were away')).toBeVisible();
  await expect(second.getByText('only on the first')).toHaveCount(0);
  await check(second, 'a chat on a linked phone, dark');
});

test('groups work on a linked browser, and only the first device manages them', async ({
  browser,
}) => {
  const [first, friend] = [await signUp(browser, 'dev_eva'), await signUp(browser, 'dev_fox')];
  await befriend(first, friend, ['dev_eva', 'dev_fox']);
  const second = await linkBrowser(first);
  await second.goto('/#new-group');
  await expect(second.getByText('Groups are managed on your first device')).toBeVisible();
  await expect(second.getByLabel('Group name')).toHaveCount(0);
  await check(second, 'no new group here');

  await first.goto('/#new-group');
  await first.getByLabel('Group name').fill('Picnic');
  await first.getByRole('checkbox', { name: /dev_fox/ }).check();
  await first.getByRole('button', { name: /^Create/ }).click();
  await friend.getByRole('link', { name: /Picnic/ }).click();
  await friend.getByRole('button', { name: 'Join' }).click();
  await second.goto('/');
  await second.getByRole('link', { name: /Picnic/ }).click();
  // Only those who have joined, as far as this browser knows, get what it sends.
  await expect(second.getByText('dev_fox joined').last()).toBeVisible();
  await send(second, 'Who brings bread?');
  await expect(message(friend, 'Who brings bread?')).toBeVisible();
  await expect(message(first, 'Who brings bread?')).toBeVisible();
  await send(friend, 'I do');
  await expect(message(second, 'I do')).toBeVisible();
  await second.getByRole('link', { name: /details/i }).click();
  await expect(second.getByRole('heading', { name: '2 members' })).toBeVisible();
  for (const name of ['Edit group', 'Invite contacts', 'Leave group', 'Manage dev_fox']) {
    await expect(second.getByRole('button', { name })).toHaveCount(0);
  }
  await expect(second.getByText('Groups are managed on your first device')).toBeVisible();
  await check(second, 'group details on a linked browser');
});

test('a removed browser gets nothing more, and can delete what it has', async ({ browser }) => {
  const [first, friend] = [await signUp(browser, 'dev_gil'), await signUp(browser, 'dev_hal')];
  await befriend(first, friend, ['dev_gil', 'dev_hal']);
  const second = await linkBrowser(first);
  await send(friend, 'for both');
  await toChat(second, 'dev_hal');
  await expect(message(second, 'for both')).toBeVisible();
  await second.context().setOffline(true);

  await first.getByRole('button', { name: /^Remove device/ }).click();
  await first.getByRole('button', { name: 'Remove device', exact: true }).click();
  await expect(first.getByText('The device was removed.')).toBeVisible();
  await send(friend, 'after the removal');
  await expect(friend.getByText('dev_gil removed a device').first()).toBeVisible();
  await toChat(first, 'dev_hal');
  await expect(message(first, 'after the removal')).toBeVisible();

  await second.context().setOffline(false);
  await expect(second.getByRole('heading', { name: 'This browser was removed' })).toBeVisible({
    timeout: 45_000,
  });
  await check(second, 'the removed browser');
  // Removing deletes nothing there, and the page says so.
  await second.getByRole('button', { name: 'Read the chats that are here' }).click();
  await expect(message(second, 'for both')).toBeVisible();
  await expect(second.getByText('after the removal')).toHaveCount(0);
  await second.reload();
  await second.getByRole('button', { name: 'Delete everything here' }).click();
  await second.getByRole('button', { name: 'Delete keys and messages' }).click();
  await expect(second.getByLabel('Choose a username')).toBeVisible();
  const left = await second.evaluate(async () => (await indexedDB.databases()).length);
  expect(left).toBe(0);
});

test('a linked browser has its own lock, and can stop without touching the account', async ({
  browser,
}) => {
  const [first, friend] = [await signUp(browser, 'dev_ivy'), await signUp(browser, 'dev_jim')];
  await befriend(first, friend, ['dev_ivy', 'dev_jim']);
  const second = await linkBrowser(first);
  await toSecurity(second);
  await expect(second.getByRole('region', { name: 'Devices' })).toContainText('First device');
  await expect(second.getByRole('button', { name: 'Link a device' })).toHaveCount(0);
  await expect(second.getByRole('button', { name: 'Make a recovery file' })).toHaveCount(0);
  await check(second, 'security on a linked browser');
  await second.getByRole('button', { name: 'Set a passphrase' }).click();
  await setPassphrase(second);
  await second.getByRole('button', { name: 'Lock now' }).click();
  await send(friend, 'behind the lock');
  await unlock(second);
  await toChat(second, 'dev_jim');
  await expect(message(second, 'behind the lock')).toBeVisible();

  await second.goto('/#settings');
  await second.getByRole('button', { name: 'Stop using this browser' }).click();
  await check(second, 'the question before stopping');
  await second.getByRole('button', { name: 'Delete keys and messages' }).click();
  await expect(second.getByLabel('Choose a username')).toBeVisible();
  await send(friend, 'still an account');
  await toChat(first, 'dev_jim');
  await expect(message(first, 'still an account')).toBeVisible();
});

test('a lost account comes back with its recovery file', async ({ browser }) => {
  const [first, friend] = [await signUp(browser, 'dev_kim'), await signUp(browser, 'dev_leo')];
  await befriend(first, friend, ['dev_kim', 'dev_leo']);
  await toSecurity(first);
  await first.getByRole('button', { name: 'Make a recovery file' }).click();
  const code = (await first.locator('.recovery-code').innerText()).trim();
  await check(first, 'the recovery file');
  const downloading = first.waitForEvent('download');
  await first.getByRole('link', { name: 'Download the file' }).click();
  const buffer = await readFile(await (await downloading).path());
  await first.context().close();

  const next = await newBrowser(browser, PHONE);
  await next.getByRole('button', { name: 'Recover an account with a file' }).click();
  await check(next, 'the form for recovery');
  await next.getByLabel('Recovery file').setInputFiles({ name: 'my file', mimeType: '', buffer });
  await next.getByLabel('Recovery code').fill('AAAA-BBBB');
  await next.getByRole('button', { name: 'Recover the account' }).click();
  await expect(next.getByText('The code does not fit this file')).toBeVisible();
  await next.getByLabel('Recovery code').fill(code);
  await next.getByRole('button', { name: 'Recover the account' }).click();
  await expect(next.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
  await next.reload();
  await expect(next.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });

  await next.getByLabel('Find someone by username').fill('dev_leo');
  await next.getByRole('button', { name: 'Find', exact: true }).click();
  await next.getByRole('button', { name: 'Ask to be contacts' }).click();
  await expect(
    friend.getByRole('heading', { name: 'The keys for dev_kim have changed' }),
  ).toBeVisible();
  await expect(friend.getByText('recovery file')).toBeVisible();
  await expect(friend.getByLabel(/^Message to/)).toHaveCount(0);
  await check(friend, 'keys after a recovery');
  await friend.getByRole('button', { name: 'Accept new keys' }).click();
  await friend.getByRole('button', { name: 'Accept the keys' }).click();
  await send(friend, 'Welcome back');
  await expect(message(next, 'Welcome back')).toBeVisible();
});

test('a recovery file asks for the passphrase first', async ({ browser }) => {
  const page = await signUp(browser, 'dev_mia');
  await toSecurity(page);
  await page.getByRole('button', { name: 'Set a passphrase' }).click();
  await setPassphrase(page);
  await page.getByRole('button', { name: 'Make a recovery file' }).click();
  const panel = page.getByRole('region', { name: 'Recovery file' });
  await panel.getByLabel('Your passphrase').fill('wrong one here');
  await page.getByRole('button', { name: 'Make the file' }).click();
  await expect(page.getByText('That is not your passphrase.')).toBeVisible();
  await panel.getByLabel('Your passphrase').fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Make the file' }).click();
  await expect(page.locator('.recovery-code')).toBeVisible();
});
