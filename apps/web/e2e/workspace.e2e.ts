import { type Page, expect, test } from '@playwright/test';
import {
  ARRIVED,
  PHONE,
  act,
  befriend,
  check,
  isChrome,
  message,
  openChat,
  send,
  signUp,
} from './helpers.ts';

/** What came with the new workspace: the palette, the narrow column, new messages and pictures. */

const palette = (page: Page) => page.getByRole('dialog', { name: 'Go to' });

test('the command palette works with the keyboard alone', async ({ browser }) => {
  const [cora, dave] = await Promise.all([
    signUp(browser, 'pal_cora'),
    signUp(browser, 'pal_dave'),
  ]);
  await openChat(cora, 'pal_dave');
  await send(cora, 'Hello');
  await cora.goto('/#contacts');
  const link = cora.getByRole('link', { name: 'Security' });
  await link.focus();

  await cora.keyboard.press('Control+k');
  const field = palette(cora).getByRole('combobox');
  await expect(field).toBeFocused();
  await cora.keyboard.press('Escape');
  await expect(palette(cora)).toBeHidden();
  await expect(link, 'the focus returns').toBeFocused();

  await cora.keyboard.press('Control+k');
  await field.fill('nobody-has-this-name');
  await expect(palette(cora).getByRole('option')).toHaveCount(0);
  await cora.keyboard.press('Enter'); // Nothing to choose, so nothing happens.
  await expect(palette(cora)).toBeVisible();
  await field.fill('dave');
  await expect(palette(cora).getByRole('option', { selected: true })).toContainText('pal_dave');
  await cora.keyboard.press('Enter');
  await expect(message(cora, 'Hello')).toBeVisible();
  await expect(palette(cora)).toBeHidden();

  await cora.keyboard.press('Control+k');
  await cora.keyboard.press('ArrowDown');
  await expect(palette(cora).getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');
  await field.fill('new chat');
  await cora.keyboard.press('Enter');
  await expect(cora.getByLabel('Find someone by username')).toBeFocused();
  await dave.close();
});

test('the column of chats stays narrow after a reload', async ({ browser }) => {
  const page = await signUp(browser, 'nar_nora');
  const sidebar = page.locator('.sidebar');
  const width = async () => (await sidebar.boundingBox())?.width ?? 0;
  const wide = await width();
  await page.getByRole('button', { name: 'Hide the names' }).click();
  await expect.poll(width).toBeLessThan(wide / 3);
  await page.reload();
  await expect.poll(width).toBeLessThan(wide / 3);
  await page.getByRole('button', { name: 'Show the names' }).click();
  await expect.poll(width).toBe(wide);
});

test('a line marks the first new message, and a button leads back down', async ({ browser }) => {
  const [lea, max] = await Promise.all([signUp(browser, 'new_lea'), signUp(browser, 'new_max')]);
  await befriend(lea, max, ['new_lea', 'new_max']);
  await send(max, 'Seen before');
  await expect(message(lea, 'Seen before')).toBeVisible();
  await lea.goto('/#contacts');
  await send(max, 'First new one');
  await send(max, 'Second new one');
  const unread = lea.locator('.sidebar').getByRole('link', { name: /new_max/ });
  await expect(unread.locator('.unread')).toContainText('2');
  await unread.click();
  const line = lea.locator('.new-line');
  await expect(line).toHaveCount(1);
  await expect(line.locator('xpath=..')).toContainText('First new one');
  // Reading them does not take the line away, and opening the chat again does.
  await expect(message(max, 'Second new one')).toContainText('Read');
  await expect(line).toHaveCount(1);
  await lea.goto('/#contacts');
  await unread.click();
  await expect(message(lea, 'Second new one')).toBeVisible();
  await expect(line).toHaveCount(0);

  await send(lea, Array.from({ length: 60 }, () => 'Line').join('\n'));
  await expect(message(lea, 'Line')).toBeVisible(); // Before that, there is nothing to scroll.
  const down = lea.getByRole('button', { name: 'To the newest message' });
  await expect(down).toHaveCount(0);
  await lea.locator('.scroller').evaluate((scroller) => {
    scroller.scrollTop = -900;
  });
  await down.click();
  await expect(down).toHaveCount(0);
});

test('the search marks what it found, and says when there is nothing', async ({ browser }) => {
  const [ida, jon] = await Promise.all([signUp(browser, 'see_ida'), signUp(browser, 'see_jon')]);
  await openChat(ida, 'see_jon');
  await send(ida, 'The lantern is in the shed');
  const search = ida.getByLabel('Search chats and messages');
  await search.fill('LANTERN');
  await expect(ida.locator('mark')).toHaveText('lantern');
  await search.fill('submarine');
  await expect(ida.getByText('Nothing here contains')).toBeVisible();
  await ida.getByRole('button', { name: 'Clear the search' }).click();
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await jon.close();
});

test('the search understands people, kinds and times, and says how', async ({ browser }) => {
  const [ina, jan] = await Promise.all([signUp(browser, 'rul_ina'), signUp(browser, 'rul_jan')]);
  await befriend(ina, jan, ['rul_ina', 'rul_jan']);
  await send(ina, 'The lantern is in the shed');
  await expect(message(jan, 'The lantern is in the shed')).toBeVisible();
  await send(jan, 'Then I need a letter from you today');
  await expect(message(ina, 'Then I need a letter')).toBeVisible();
  const search = ina.getByLabel('Search chats and messages');
  const list = ina.getByRole('navigation', { name: 'Conversations' });

  await search.fill('from rul_jan today');
  await expect(list.getByText(/^Understood as: from rul_jan · /)).toBeVisible();
  await expect(list.getByRole('link', { name: /Then I need/ })).toBeVisible();
  await expect(list.getByRole('link', { name: /lantern/ })).toHaveCount(0);
  await check(ina, 'search with rules');

  // What arrives in the meantime appears by itself.
  await send(jan, 'And a stamp');
  await expect(list.getByRole('link', { name: /And a stamp/ })).toBeVisible();

  await search.fill('lantern from me');
  await expect(list.getByText('Understood as: from you · with “lantern”')).toBeVisible();
  await expect(list.getByRole('link', { name: /lantern/ })).toBeVisible();

  await search.fill('photos from rul_jan');
  await expect(list.getByText(/^Nothing here fits/)).toBeVisible();
  await expect(list.getByText('Understood as: Photo · from rul_jan')).toBeVisible();

  // Ordinary words stay ordinary words.
  await search.fill('letter from you');
  await expect(list.locator('mark')).toHaveText('letter from you');
  await jan.close();
});

test('the arrows lead from one picture to the next', async ({ browser }) => {
  const [amy, bob] = await Promise.all([signUp(browser, 'gal_amy'), signUp(browser, 'gal_bob')]);
  await befriend(amy, bob, ['gal_amy', 'gal_bob']);
  for (const [name, colour] of [
    ['one.png', '#246'],
    ['two.png', '#642'],
  ] as const) {
    const base64 = await amy.evaluate((fill) => {
      const canvas = document.createElement('canvas');
      canvas.width = 60;
      canvas.height = 40;
      const context = canvas.getContext('2d');
      if (context) context.fillStyle = fill;
      context?.fillRect(0, 0, 60, 40);
      return canvas.toDataURL('image/png').split(',')[1] ?? '';
    }, colour);
    const file = { name, mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') };
    await amy.locator('input[type=file]').first().setInputFiles(file);
    await amy.getByRole('dialog').getByRole('button', { name: /^Send/ }).click();
    await expect(amy.getByRole('dialog')).toBeHidden();
  }
  const pictures = bob.locator('.picture');
  await expect(pictures).toHaveCount(2);
  await pictures.first().click();
  const viewer = bob.locator('.viewer[open]');
  await expect(viewer).toHaveCount(1);
  const first = await viewer.getAttribute('aria-label');
  await expect(viewer.getByRole('button', { name: 'Previous picture' })).toBeDisabled();
  await bob.waitForTimeout(400); // The first one grows out of its preview.
  // Between two pictures nothing moves, and the chat behind them never shines through.
  const looks = await bob.evaluate(async () => {
    const seen = new Set<string>();
    document.querySelector<HTMLElement>('.viewer[open] .is-next')?.click();
    const start = performance.now();
    while (performance.now() - start < 400) {
      await new Promise(requestAnimationFrame);
      const viewers = [...document.querySelectorAll('.viewer[open]')];
      seen.add(
        `opacity ${String(Math.max(0, ...viewers.map((one) => Number(getComputedStyle(one).opacity))))}`,
      );
      for (const one of viewers)
        if (one.querySelector('img')?.getAnimations().length) seen.add('the photo moves');
    }
    return [...seen];
  });
  expect(looks).toEqual(['opacity 1']);
  await expect(viewer.getByRole('button', { name: 'Next picture' })).toBeDisabled();
  await bob.keyboard.press('ArrowLeft');
  await expect(viewer.getByRole('button', { name: 'Previous picture' })).toBeDisabled();
  await bob.keyboard.press('ArrowRight');
  await expect(viewer.getByRole('button', { name: 'Next picture' })).toBeDisabled();
  await expect(viewer).toHaveCount(1);
  await bob.keyboard.press('ArrowLeft');
  await expect(viewer.getByRole('button', { name: 'Previous picture' })).toBeDisabled();
  await expect(viewer).toHaveAttribute('aria-label', first ?? '');
  await bob.keyboard.press('Escape');
  await expect(pictures.first()).toBeFocused();
});

test('the first steps follow what was really done', async ({ browser }) => {
  const [una, vic] = await Promise.all([signUp(browser, 'fst_una'), signUp(browser, 'fst_vic')]);
  const steps = una.getByRole('region', { name: 'First steps' });
  const isDone = (title: string) => steps.getByRole('listitem').filter({ hasText: title });
  await expect(isDone('Find a friend')).not.toContainText('Done');
  await steps.getByRole('button', { name: 'Find someone' }).click();
  await expect(una.getByLabel('Find someone by username')).toBeFocused();
  await openChat(una, 'fst_vic');
  await send(una, 'Hello');
  await act(una, 'Hello', 'Reply');
  await una.goto('/#/');
  await expect(isDone('Find a friend')).toContainText('Done');
  await steps.getByRole('link', { name: 'Compare' }).click();
  await una.getByRole('button', { name: 'Compare numbers' }).click();
  await una.getByRole('button', { name: 'Mark as verified' }).click();
  await una.goto('/#/');
  await expect(isDone('Compare a safety number')).toContainText('Done');
  await expect(isDone('Make a backup')).not.toContainText('Done');
  await vic.close();
});

/** The names of what starts to move, except the answer of a button to a press. */
const recordMotion = (page: Page) =>
  page.evaluateHandle(() => {
    const seen: string[] = [];
    const add = (event: TransitionEvent | AnimationEvent) => {
      const { target } = event;
      if (target instanceof Element && !target.matches('a, button'))
        seen.push(
          `${target.className} ${'propertyName' in event ? event.propertyName : event.animationName}`,
        );
    };
    document.addEventListener('transitionrun', add);
    document.addEventListener('animationstart', add);
    return seen;
  });

test('the palette never moves', async ({ browser }) => {
  const page = await signUp(browser, 'pal_still');
  const seen = await recordMotion(page);
  const palette = page.getByRole('dialog', { name: 'Go to' });
  const open = [
    () => page.getByRole('button', { name: /^Go to/ }).click(),
    // After a press with the mouse, browsers do not count this as using the keyboard.
    () => page.keyboard.press('ControlOrMeta+k'),
  ];
  for (const press of open) {
    await page.getByRole('heading', { name: 'Start your first chat' }).click();
    await press();
    await expect(palette).toBeVisible();
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
  }
  expect(await seen.jsonValue()).toEqual([]);
});

test('the palette opens again at once after it was closed', async ({ browser }) => {
  const page = await signUp(browser, 'pal_again');
  const palette = page.getByRole('dialog', { name: 'Go to' });
  await page.keyboard.press('ControlOrMeta+k');
  await expect(palette).toBeVisible();
  // Before the app hears that it was closed, which takes a moment on a slow computer.
  await page.evaluate(async () => {
    document.querySelector<HTMLDialogElement>('dialog[open]')?.close();
    dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, metaKey: true }));
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
  await expect(palette).toBeVisible();
  await expect(palette.getByRole('combobox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
});

test('phones: a chat is there at once', async ({ browser }) => {
  const [page] = await Promise.all([signUp(browser, 'pho_amy', PHONE), signUp(browser, 'pho_bob')]);
  await openChat(page, 'pho_bob');
  await page.getByLabel(/^Message to/).fill('Hello');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  // A message that is still on its way fades a little, which is right.
  await expect(message(page, 'Hello')).toContainText(ARRIVED);
  await page.getByRole('link', { name: 'Back to the chats' }).click();
  const seen = await recordMotion(page);
  await page.getByRole('link', { name: /pho_bob/ }).click();
  await expect(page.getByLabel('Message to pho_bob')).toBeVisible();
  await page.waitForTimeout(300);
  expect(await seen.jsonValue()).toEqual([]);
});

test('the dialog for the timer leaves like the others, and can be opened again meanwhile', async ({
  browser,
}) => {
  test.skip(!isChrome, 'Other browsers close dialogs at once, or cannot be tested reliably');
  const [page] = await Promise.all([signUp(browser, 'tim_amy'), signUp(browser, 'tim_bob')]);
  await openChat(page, 'tim_bob');
  await page.locator('.transcript').click();
  const button = page.getByRole('button', { name: 'Set a timer for messages' });
  const dialog = page.getByRole('dialog', { name: 'Set timer' });
  await button.click();
  await dialog.getByLabel('1 hour').check();
  await page.waitForTimeout(300);
  const opacity = await page.evaluate(async () => {
    const leaving = document.querySelector<HTMLDialogElement>('dialog[open]');
    leaving?.querySelector<HTMLElement>('.dialog-actions button')?.click();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const now = leaving?.isConnected ? Number(getComputedStyle(leaving).opacity) : 0;
    document.querySelector<HTMLElement>('.timer-button')?.click();
    return now;
  });
  expect(opacity).toBeGreaterThan(0);
  expect(opacity).toBeLessThan(1);
  await page.waitForTimeout(300);
  await expect(dialog).toHaveCount(1);
  await expect(dialog.getByLabel('Off')).toBeChecked();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(button, 'the focus returns').toBeFocused();
});

test('files can be chosen again while the dialog before leaves', async ({ browser }) => {
  test.skip(!isChrome, 'Other browsers close dialogs at once, or cannot be tested reliably');
  const [page] = await Promise.all([signUp(browser, 'fil_amy'), signUp(browser, 'fil_bob')]);
  await openChat(page, 'fil_bob');
  const dialog = page.getByRole('dialog', { name: 'Send 1 file' });
  const choose = (name: string) =>
    page
      .locator('input[type="file"]')
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('x') });
  await choose('first.txt');
  await expect(dialog.getByText('first.txt')).toBeVisible();
  // Long enough for the test to choose the next one meanwhile.
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--leave', '3s');
  });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.send-files:not([open])'), 'still leaving').toHaveCount(1);
  await choose('second.txt');
  await expect(dialog.getByText('second.txt')).toBeVisible();
  await page.waitForTimeout(3200);
  await expect(page.locator('.send-files')).toHaveCount(1);
  await expect(dialog.getByText('second.txt')).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.removeProperty('--leave');
  });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.send-files'), 'nothing stays in memory').toHaveCount(0);
});
