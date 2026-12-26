/**
 * Every screen with real content at eight widths, from a small phone to a large monitor. With
 * PICTURES set to a folder, it also saves a picture of each: PICTURES=D:/pictures npx playwright
 * test responsive
 */
import { type Browser, type Page, expect, test } from '@playwright/test';
import { ARRIVED, act, befriend, message, openChat, signUp } from './helpers.ts';

const WIDTHS = [
  [320, 640],
  [375, 812],
  [430, 932],
  [768, 1024],
  [1024, 768],
  [1280, 800],
  [1440, 900],
  [1920, 1080],
] as const;
const folder = process.env['PICTURES'];
/** Which screens to take pictures of, for example "contacts|group". */
const wanted = new RegExp(process.env['SCREENS'] ?? '');

/** What is wrong with the controls on the screen. Each is scrolled to, as people would. */
const findFaults = (page: Page) =>
  page.evaluate(() => {
    const faults: string[] = [];
    const wide = document.documentElement.scrollWidth - innerWidth;
    if (wide > 0) faults.push(`scrolls sideways by ${String(wide)}`);
    const modal = document.querySelector('dialog[open]');
    const controls = (modal ?? document).querySelectorAll<HTMLElement>(
      'a[href], button, input, textarea, select, summary',
    );
    for (const control of controls) {
      const isShown = control.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      if (!isShown || control.matches('[type=file], :disabled')) continue;
      // A checkbox is as large as the row it is in.
      const target = control.closest('label') ?? control;
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
      const { left, right, top, width, height } = target.getBoundingClientRect();
      const name = (control.innerText || control.id || control.className).trim().slice(0, 40);
      if (left < -1 || right > innerWidth + 1) faults.push(`${name}: outside`);
      // Links inside a sentence may be as high as the line.
      const isText = getComputedStyle(target).display === 'inline';
      if (!isText && (width < 24 || height < 24))
        faults.push(`${name}: ${String(width)} by ${String(height)}`);
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      if (!isText && hit && !target.contains(hit) && !hit.contains(target))
        faults.push(`${name}: covered by ${hit.className || hit.tagName}`);
    }
    return faults;
  });

async function review(page: Page, screen: string): Promise<void> {
  // They lie over the page on purpose, and go away by themselves.
  await page.evaluate(() => {
    for (const one of document.querySelectorAll<HTMLElement>('.notices .icon-button')) one.click();
  });
  await expect(page.locator('.notices li')).toHaveCount(0);
  // One that was just closed still fades out, and cannot be pressed any more.
  if (!screen.startsWith('dialog')) await expect(page.locator('dialog:visible')).toHaveCount(0);
  for (const [width, height] of WIDTHS) {
    await page.setViewportSize({ width, height });
    expect.soft(await findFaults(page), `${screen} at ${String(width)}`).toEqual([]);
    if (!folder || !wanted.test(screen)) continue;
    await page.evaluate(() => {
      for (const area of document.querySelectorAll('main, .details, dialog, .scroller, .sidebar *'))
        area.scrollTop = 0;
    });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: `${folder}/${screen}-${String(width)}-${colorScheme}.png` });
    }
  }
}

const open = (browser: Browser, name: string) =>
  signUp(browser, name, { reducedMotion: 'reduce', locale: 'en-GB' });

/** Clicks, because Enter starts a new line on phones. */
async function say(page: Page, text: string): Promise<void> {
  await page.getByLabel(/^Message to/).fill(text);
  await page.locator('.send').click();
  await expect(message(page, text)).toBeVisible();
}

test.describe.configure({ timeout: 120_000 });

test('chats, contacts and groups', async ({ browser }) => {
  const maya = await open(browser, 'wide_maya');
  await review(maya, 'home-empty');
  await maya.goto('/#contacts');
  await review(maya, 'contacts-empty');
  await maya.goto('/#new-group');
  await review(maya, 'new-group-empty');
  await maya.goto('/#/');

  const tom = await open(browser, 'wide_tom_with_a_very_long_name');
  const others = await Promise.all(['wide_ana', 'wide_ben'].map((name) => open(browser, name)));
  for (const other of others) {
    await openChat(other, 'wide_maya');
    await say(other, 'Hello, can we be contacts? It is about the hut in the mountains.');
    await expect(other.getByRole('article')).toContainText(ARRIVED);
    await other.close();
  }
  await openChat(maya, 'wide_ben');
  await review(maya, 'chat-request');
  await maya.getByRole('button', { name: 'Decline', exact: true }).click();
  await review(maya, 'dialog-decline');
  await maya.getByRole('button', { name: 'Keep the request' }).click();
  await maya.getByRole('button', { name: 'Block', exact: true }).first().click();
  await review(maya, 'dialog-block');
  await maya.getByRole('dialog').getByRole('button', { name: 'Block', exact: true }).click();
  await review(maya, 'chat-blocked');
  await befriend(maya, tom, ['wide_maya', 'wide_tom_with_a_very_long_name']);
  await review(maya, 'chat-new');

  await say(tom, 'Did you find the spare key?');
  await say(maya, 'Yes, in the blue bowl.');
  await say(maya, `Look: https://example.org/${'long-address-'.repeat(12)}`);
  await say(
    tom,
    'Ten is fine. The bakery opens at nine, so I can bring bread and the good cheese from last time.\nAnything else?',
  );
  await expect(message(maya, 'Ten is fine')).toBeVisible();
  await act(maya, 'Ten is fine', '👍');
  await act(maya, 'Ten is fine', 'Reply');
  await review(maya, 'chat-replying');
  await say(maya, 'Coffee!');
  await maya
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'A plan with a rather long name for the weekend.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('bread, cheese, coffee'),
    });
  await expect(maya.getByRole('heading', { name: /^Send/ })).toBeVisible();
  await review(maya, 'dialog-files');
  await maya.getByRole('dialog').getByRole('button', { name: /^Send/ }).click();
  await expect(message(maya, 'A plan with a rather')).toBeVisible();
  await act(maya, 'Coffee!', 'Edit');
  await maya.getByLabel('Edit your message').fill('Coffee, and two cups.');
  await maya.locator('.send').click();
  await expect(message(maya, 'Coffee, and two cups.')).toContainText('Edited');
  await review(maya, 'chat');

  await message(maya, 'Did you find').hover();
  await message(maya, 'Did you find')
    .getByRole('button', { name: 'More about this message' })
    .click();
  await review(maya, 'dialog-actions');
  await maya.keyboard.press('Escape');
  await maya.setViewportSize({ width: 1280, height: 800 });
  await maya.keyboard.press('Control+k');
  await review(maya, 'dialog-palette');
  await maya.keyboard.press('Escape');
  await maya.setViewportSize({ width: 1280, height: 800 });
  await maya.keyboard.press('Control+k');
  await maya.getByRole('combobox').fill('shortcuts');
  await maya.keyboard.press('Enter');
  await review(maya, 'dialog-shortcuts');
  await maya.keyboard.press('Escape');
  await maya.goto('/#/');
  await maya.getByLabel('Search chats and messages').fill('nothing-has-this-name');
  await expect(maya.getByRole('button', { name: 'Find someone new' })).toBeVisible();
  await review(maya, 'search-empty');
  await maya.getByRole('button', { name: 'Clear the search' }).click();
  await review(maya, 'home');
  await maya.goto('/#/wide_tom_with_a_very_long_name');
  await maya.setViewportSize({ width: 1280, height: 800 });
  await maya.getByRole('button', { name: 'Hide the names' }).click();
  await review(maya, 'chat-narrow');
  await maya.setViewportSize({ width: 1280, height: 800 });
  await maya.getByRole('button', { name: 'Show the names' }).click();
  await maya.getByRole('link', { name: 'Details' }).click();
  await review(maya, 'details');
});

test('groups and contacts', async ({ browser }) => {
  const maya = await open(browser, 'crew_maya');
  const tom = await open(browser, 'crew_tom');
  await befriend(maya, tom, ['crew_maya', 'crew_tom']);
  await maya.goto('/#new-group');
  await maya.getByLabel('Group name').fill('Hut weekend');
  await maya.getByRole('checkbox').first().check();
  await review(maya, 'new-group');
  await maya.getByRole('button', { name: 'Create group' }).click();
  await expect(maya.getByRole('heading', { name: 'Hut weekend' })).toBeVisible();
  await say(maya, 'Who brings the lamp?');
  await review(maya, 'group');
  await maya.getByRole('link', { name: 'Details' }).click();
  await review(maya, 'group-details');
  await maya.goto('/#contacts');
  await review(maya, 'contacts');
  await maya.goto('/#/');
  await review(maya, 'home');
});

test('sign-up and the Lab', async ({ browser }) => {
  const start = await (await browser.newContext({ reducedMotion: 'reduce' })).newPage();
  await start.goto('/');
  await review(start, 'sign-up');
  for (const [name, address] of [
    ['lab', '/lab.html'],
    ['lab-attack', '/lab.html#attacks/replay'],
    ['lab-protocol', '/lab.html#protocol/ratchet'],
    ['lab-key-log', '/lab.html#key-log/consistency-right'],
  ] as const) {
    await start.goto(address);
    await expect(start.getByRole('heading', { level: 2 }).first()).toBeVisible();
    await review(start, name);
  }
  await start
    .getByRole('button', { name: /^Step \d+/ })
    .last()
    .click();
  await expect(start.getByText('That was the last step.')).toBeVisible();
  await review(start, 'lab-end');
});

test('settings and security', async ({ browser }) => {
  const maya = await open(browser, 'wide_kim');
  for (const name of [
    'settings',
    'settings-preferences',
    'settings-privacy',
    'security',
    'security-events',
    'security-report',
  ]) {
    await maya.goto(`/#${name}`);
    await expect(maya.getByText('Loading', { exact: true })).toHaveCount(0);
    await review(maya, name);
  }
  await maya.goto('/#security');
  await maya.getByRole('button', { name: 'Make a backup' }).last().click();
  await expect(maya.getByText('Your recovery code')).toBeVisible({ timeout: 15_000 });
  await review(maya, 'security-backup');
});
