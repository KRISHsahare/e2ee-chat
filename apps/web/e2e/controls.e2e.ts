/**
 * Controls that no other browser test presses. A list of every control that was shown and never
 * used in the whole suite led to them. See docs/AEGIS_FINAL_TEST_REPORT.md.
 */
import { type Page, expect, test } from '@playwright/test';
import { PASSPHRASE, act, befriend, message, send, setPassphrase, signUp } from './helpers.ts';

test.afterEach(({ browser }) => Promise.all(browser.contexts().map((context) => context.close())));

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });

test('messages: unpin, jump to a quote, delete here, and show earlier ones', async ({
  browser,
}) => {
  // It sends more than a hundred messages, one after the other.
  test.setTimeout(150_000);
  const [ann, ben] = await Promise.all([signUp(browser, 'ctl_ann'), signUp(browser, 'ctl_ben')]);
  await befriend(ann, ben, ['ctl_ann', 'ctl_ben']);
  await send(ann, 'The first line');
  await act(ann, 'The first line', 'Pin for everyone');
  await expect(button(ben, 'Pinned The first line')).toBeVisible();
  await act(ann, 'The first line', 'Unpin');
  await expect(button(ben, /^Pinned/)).toHaveCount(0);

  await act(ben, 'The first line', 'Reply');
  await send(ben, 'An answer');
  await button(ann, /^Reply to You/).click();
  await expect(ann).toHaveURL(/#\/ctl_ben/);

  await act(ann, 'An answer', 'Delete for me');
  await button(ann, 'Keep message').click();
  await expect(message(ann, 'An answer')).toBeVisible();
  await act(ann, 'An answer', 'Delete for me');
  await ann.getByRole('dialog').getByRole('button', { name: 'Delete for me' }).click();
  await expect(message(ann, 'An answer')).toHaveCount(0);
  await expect(message(ben, 'An answer')).toBeVisible();

  for (let line = 0; line < 105; line += 1) await send(ann, `Line ${String(line)}.`);
  // They appear when all are saved, which took 23 seconds in WebKit on Windows.
  await expect(message(ann, 'Line 104.')).toBeVisible({ timeout: 60_000 });
  await ann.reload();
  await expect(ann.getByRole('article')).not.toHaveCount(0);
  await expect(message(ann, 'The first line')).toHaveCount(0);
  await button(ann, 'Show earlier messages').click();
  await expect(message(ann, 'The first line')).toBeVisible();
});

test('a contact and a group: mute, block, invite, make an administrator, leave', async ({
  browser,
}) => {
  const [cat, dan] = await Promise.all([signUp(browser, 'ctl_cat'), signUp(browser, 'ctl_dan')]);
  await befriend(cat, dan, ['ctl_cat', 'ctl_dan']);
  await cat.goto('/#/ctl_dan/details');
  await button(cat, 'Mute for 8 hours').click();
  await expect(cat.getByText(/^Notifications for this chat are off until/)).toBeVisible();
  await button(cat, 'Unmute').click();
  await expect(button(cat, 'Mute always')).toBeVisible();

  await cat.goto('/#new-group');
  await cat.getByLabel('Group name').fill('Rowing');
  await cat.getByLabel('ctl_dan').check();
  await button(cat, 'Create group').click();
  await dan.getByRole('link', { name: /Rowing/ }).click();
  await button(dan, 'Join').click();
  await expect(cat.getByRole('log').getByText('ctl_dan joined')).toBeVisible();

  await cat.getByRole('main').getByRole('link', { name: 'Details' }).click();
  await button(cat, 'Edit group').click();
  await cat.getByLabel('Description').fill('On Sundays');
  await button(cat, 'Save').click();
  await expect(cat.getByText('On Sundays')).toBeVisible();
  await button(cat, 'Manage ctl_dan').click();
  await button(cat, 'Make an administrator').click();
  await expect(cat.locator('.badge', { hasText: 'Administrator' })).toHaveCount(2);

  await dan.getByRole('main').getByRole('link', { name: 'Details' }).click();
  await expect(dan.getByText('On Sundays')).toBeVisible();
  await expect(button(dan, 'Invite contacts')).toBeVisible();
  await button(dan, 'Leave group').click();
  await button(dan, 'Stay').click();
  await button(dan, 'Leave group').click();
  await dan.getByRole('dialog').getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(cat.getByRole('heading', { name: '1 member' })).toBeVisible();
});

test('settings: every switch is kept, and the passphrase can be changed', async ({ browser }) => {
  const page = await signUp(browser, 'ctl_eve');
  for (const [address, least] of [
    ['/#settings-preferences', 5],
    ['/#settings-privacy', 4],
  ] as const) {
    await page.goto(address);
    // The one for the system needs an answer from the browser, and has a test of its own.
    const switches = page
      .locator('label.toggle:visible', { hasNotText: 'outside the browser' })
      .getByRole('checkbox');
    await expect(switches.first()).toBeVisible();
    const all = await switches.all();
    expect(all.length, address).toBeGreaterThanOrEqual(least);
    const before = await Promise.all(all.map((one) => one.isChecked()));
    for (const [index, one] of all.entries()) {
      await one.click();
      await expect(one).toBeChecked({ checked: !before[index] });
    }
    await page.reload();
    for (const [index, wasOn] of before.entries())
      await expect(switches.nth(index)).toBeChecked({ checked: !wasOn });
  }

  await page.goto('/#security');
  await button(page, 'Set a passphrase').first().click();
  await setPassphrase(page);
  await button(page, 'Change passphrase').click();
  await page.getByLabel('Current passphrase').fill(PASSPHRASE);
  await page.getByLabel('New passphrase', { exact: true }).fill('nine loud red lamps');
  await page.getByLabel('New passphrase again').fill('nine loud red lamps');
  await page.locator('form').getByRole('button', { name: 'Change passphrase' }).click();
  // Firefox reports a connection that is given up while it is being made.
  await expect(page.locator('.connection')).toHaveText('Connected', { timeout: 15_000 });
  await button(page, 'Lock now').click();
  await page.getByLabel('Passphrase').fill(PASSPHRASE);
  await button(page, 'Unlock').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('Passphrase').fill('nine loud red lamps');
  await button(page, 'Unlock').click();
  await expect(page.getByRole('status')).toHaveText('Connected', { timeout: 15_000 });
});
