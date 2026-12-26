/** The shared parts of the design: dialogs, tooltips, contrast settings, and how screens look. */
import { type Locator, type Page, expect, test } from '@playwright/test';
import { befriend, check, isChrome, openChat, send, signUp } from './helpers.ts';

const WINDOWS = [
  { width: 1280, height: 800 },
  { width: 390, height: 780 },
  { width: 320, height: 640 },
];

/** Whether the dialog keeps its distance to the edges, and its buttons can be seen at once. */
async function expectToFit(page: Page, name: string): Promise<void> {
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  for (const size of WINDOWS) {
    await page.setViewportSize(size);
    const label = `${name} at ${String(size.width)}`;
    const place = await dialog.evaluate((one) => {
      one.scrollTop = 0;
      const { left, right, top, bottom, width } = one.getBoundingClientRect();
      const buttons = [...one.querySelectorAll('.dialog-actions > button')].map((button) =>
        button.getBoundingClientRect(),
      );
      return {
        edges: Math.min(left, innerWidth - right, top, innerHeight - bottom),
        width,
        buttons: buttons.length,
        lowest: Math.max(...buttons.map((button) => button.bottom)) - bottom,
      };
    });
    expect(place.edges, `${label} touches an edge`).toBeGreaterThanOrEqual(15);
    expect(place.width, `${label} is too wide`).toBeLessThanOrEqual(448);
    expect(place.buttons, label).toBeGreaterThan(0);
    expect(place.lowest, `${label} hides its buttons`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

test('dialogs keep their distance, and their buttons are always visible', async ({ browser }) => {
  const tom = await signUp(browser, 'fit_tom');
  const maya = await signUp(browser, 'fit_maya', { reducedMotion: 'reduce' });
  await befriend(maya, tom, ['fit_maya', 'fit_tom']);

  await maya.getByRole('button', { name: 'Check safety number' }).click();
  await expect(maya.getByRole('heading', { name: 'Safety number with fit_tom' })).toBeFocused();
  await expectToFit(maya, 'safety number');
  // The keyboard reaches a field although the buttons lie over the end of the text.
  await maya.setViewportSize({ width: 320, height: 640 });
  await maya.getByLabel(/^Or enter the number/).focus();
  await maya.keyboard.press('Tab');
  const compare = maya.getByRole('button', { name: 'Compare', exact: true });
  await expect(compare).toBeFocused();
  const isOnTop = (one: Locator) =>
    one.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(x + width / 2, y + height - 2));
    });
  expect(await isOnTop(compare)).toBe(true);
  await maya.setViewportSize({ width: 1280, height: 800 });
  await maya.keyboard.press('Escape');

  await maya.getByRole('button', { name: 'Set a timer for messages' }).first().click();
  await expectToFit(maya, 'timer');
  await maya.keyboard.press('Escape');
  await maya.getByRole('link', { name: 'Settings' }).click();
  await maya.getByRole('button', { name: 'Delete account' }).click();
  await expectToFit(maya, 'delete account');
});

test('icon buttons say what they do, for the mouse and the keyboard', async ({ browser }) => {
  const page = await signUp(browser, 'tip_tim', { viewport: { width: 1280, height: 800 } });
  const tip = page.locator('.tooltip');
  const contacts = page.getByRole('link', { name: 'Contacts' });
  await contacts.hover();
  await expect(tip).toHaveText('Contacts');
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();

  await page.mouse.move(700, 100);
  await page.getByRole('button', { name: /^Go to/ }).focus();
  await page.keyboard.press('Tab');
  await expect(contacts).toBeFocused();
  await expect(tip).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(tip).toHaveText('Security');
  await page.keyboard.press('Enter');
  await expect(tip).toBeHidden();

  // Whoever reads one name does not wait for the next one.
  await page.mouse.move(700, 100);
  await page.waitForTimeout(400);
  await contacts.hover();
  await expect(tip).toHaveText('Contacts');
  await expect(tip).toBeVisible();
  await page.locator('#open-security').hover();
  await expect(tip).toHaveText('Security', { timeout: 200 });
  // After a while, it waits again.
  await page.mouse.move(700, 100);
  await page.waitForTimeout(400);
  await contacts.hover();
  await page.waitForTimeout(200);
  await expect(tip).toBeHidden();

  // At the edge of the window it still fits.
  await page.getByRole('link', { name: 'Settings', exact: true }).hover();
  await expect(tip).toBeVisible();
  const box = await tip.boundingBox();
  expect(box && box.x >= 0 && box.y + box.height <= 800).toBe(true);
});

test('more contrast and forced colours', async ({ browser }) => {
  const page = await signUp(browser, 'con_ina');
  await page.getByRole('link', { name: 'Security' }).click();
  const hint = page.locator('.hint').first();
  const colour = (one: Locator) => one.evaluate((element) => getComputedStyle(element).color);
  const usual = await colour(hint);
  await page.emulateMedia({ contrast: 'more' });
  expect(await colour(hint)).not.toBe(usual);
  expect(await colour(hint)).toBe(await colour(page.getByRole('heading', { name: 'Security' })));
  await check(page, 'more contrast');

  test.skip(!isChrome, 'Only Chrome can pretend that colours are forced');
  await page.emulateMedia({ contrast: null, forcedColors: 'active' });
  const line = (name: string) =>
    page
      .getByRole('link', { name })
      .evaluate((element) => getComputedStyle(element).borderBlockEndColor);
  expect(await line('Overview')).not.toBe(await line('Events'));
});

/*
 * Pictures of a few screens, compared with those in design.e2e.ts-snapshots. Letters look different
 * on every system, so this runs on Windows with Chrome only. After a change on purpose:
 * npx playwright test design --update-snapshots
 */
for (const colorScheme of ['light', 'dark'] as const) {
  test(`screens look as before (${colorScheme})`, async ({ browser }) => {
    test.skip(process.platform !== 'win32' || !isChrome, 'The pictures are from Chrome on Windows');
    const options = {
      colorScheme,
      viewport: { width: 1280, height: 800 },
      reducedMotion: 'reduce',
      locale: 'en-GB',
    } as const;
    const same = async (page: Page, name: string, hide: Locator[] = []) => {
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`${name}-${colorScheme}.png`, {
        mask: hide,
        maxDiffPixels: 100,
      });
    };
    const start = await (await browser.newContext(options)).newPage();
    await start.goto('/');
    await start.getByLabel('Choose a username').fill('x');
    await start.keyboard.press('Enter');
    await expect(start.getByRole('alert')).toContainText('does not fit');
    await same(start, 'sign-up');
    await start.goto('/lab.html#attacks/replay');
    await start.getByRole('heading', { name: 'Replay', level: 2 }).waitFor();
    await same(start, 'lab');

    const tom = await signUp(browser, `pic_tom_${colorScheme}`, options);
    const maya = await signUp(browser, `pic_maya_${colorScheme}`, options);
    // 9:05 is narrower than 12:05, and so is the message around it.
    const noon = new Date();
    noon.setHours(12, 5);
    for (const page of [tom, maya]) await page.clock.setFixedTime(noon);
    await openChat(maya, `pic_tom_${colorScheme}`);
    await openChat(tom, `pic_maya_${colorScheme}`);
    await send(tom, 'Did you find the spare key?');
    await expect(maya.getByRole('article')).toHaveCount(1);
    await send(maya, 'Yes, in the blue bowl.');
    await expect(maya.getByRole('article').last()).toContainText('Read');
    const times = [maya.locator('time'), maya.locator('.day')];
    await same(maya, 'chat', times);
    await maya.getByRole('link', { name: 'Settings' }).click();
    await same(maya, 'settings', times);
    await maya.getByRole('button', { name: 'Delete account' }).click();
    await same(maya, 'dialog', times);
  });
}
