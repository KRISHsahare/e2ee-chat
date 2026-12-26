/** Files, voice messages, disappearing messages and privacy, between real browser profiles. */
import { readFile } from 'node:fs/promises';
import { type Locator, type Page, expect, test } from '@playwright/test';
import {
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

/** Kept outside the repository. Only for looking at. */
const shot = (page: Page, name: string) =>
  process.env['SHOTS']
    ? page.screenshot({ path: `${process.env['SHOTS']}/${name}.png` })
    : Promise.resolve();

/** A square that moves for about a second. Recorded with Chrome, and like all such videos it does not say how long it is. */
const VIDEO = new URL('square.webm', import.meta.url);

const HIDDEN = 'GPS 52.5200 N 13.4050 E';

// Each user is a browser of its own, and every screen is checked twice.
test.setTimeout(90_000);

/** A photo with a place hidden in it, as phones make them. */
async function photo(page: Page, height = 600): Promise<Buffer> {
  const jpeg = await page.evaluate((canvasHeight) => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = canvasHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No canvas');
    const sky = context.createLinearGradient(0, 0, 0, 600);
    sky.addColorStop(0, '#7fa8b8');
    sky.addColorStop(1, '#e8d9b5');
    context.fillStyle = sky;
    context.fillRect(0, 0, 900, 600);
    context.fillStyle = '#3d5a4a';
    context.beginPath();
    context.moveTo(0, 600);
    context.lineTo(280, 260);
    context.lineTo(520, 480);
    context.lineTo(700, 330);
    context.lineTo(900, 600);
    context.fill();
    return canvas.toDataURL('image/jpeg').split(',')[1] ?? '';
  }, height);
  const plain = Buffer.from(jpeg, 'base64');
  const hidden = Buffer.from(`Exif\0\0${HIDDEN}`);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(hidden.length + 2);
  // Straight after the first marker, where cameras put it.
  const marker = Buffer.from([0xff, 0xe1]);
  return Buffer.concat([plain.subarray(0, 2), marker, length, hidden, plain.subarray(2)]);
}

/** In both themes, because pictures and players have colours of their own. */
async function checkBoth(page: Page, screen: string) {
  await page.emulateMedia({ colorScheme: 'dark' });
  await check(page, `${screen} (dark)`);
  await shot(page, `dark ${screen}`.replaceAll(' ', '-'));
  await page.emulateMedia({ colorScheme: 'light' });
  await check(page, screen);
}

const attach = (page: Page, ...files: { name: string; mimeType: string; buffer: Buffer }[]) =>
  page.getByLabel('Files to send').setInputFiles(files);

async function save(page: Page, press: () => Promise<void>) {
  const [download] = await Promise.all([page.waitForEvent('download'), press()]);
  return { name: download.suggestedFilename(), content: await readFile(await download.path()) };
}

/** The picture really has pixels, so it was decoded and the security policy allows it. */
const isVisible = (picture: Locator) =>
  expect
    .poll(() => picture.evaluate((element) => (element as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);

// Otherwise the pages of all tests stay open until the end, which slows the later ones down.
test.afterEach(({ browser }) => Promise.all(browser.contexts().map((context) => context.close())));

test('photos lose their hidden place, and arrive, open and can be saved', async ({ browser }) => {
  const [ada, ben] = await Promise.all([signUp(browser, 'pho_ada'), signUp(browser, 'pho_ben')]);
  await befriend(ada, ben, ['pho_ada', 'pho_ben']);
  const buffer = await photo(ada);
  expect(buffer.toString('latin1')).toContain(HIDDEN);
  await attach(ada, { name: 'mountains.jpg', mimeType: 'image/jpeg', buffer });
  const dialog = ada.getByRole('dialog', { name: 'Send 1 file' });
  await expect(dialog.getByText('hidden details are removed')).toBeVisible();
  await checkBoth(ada, 'the files to send');
  await shot(ada, 'send-files');
  await dialog.getByLabel('Message (optional)').fill('Our hike');
  await dialog.getByRole('button', { name: 'Send' }).click();

  const arrived = message(ben, 'Our hike');
  await isVisible(arrived.locator('.picture-frame img'));
  await expect(message(ada, 'Our hike')).toContainText(/Delivered|Read/);
  await checkBoth(ben, 'a chat with a photo');
  await shot(ben, 'photo');
  await arrived.getByRole('button', { name: 'Open photo' }).click();
  const viewer = ben.getByRole('dialog', { name: 'mountains.jpg' });
  await isVisible(viewer.getByRole('img'));
  await checkBoth(ben, 'a photo');
  await shot(ben, 'viewer');
  const saved = await save(ben, () => viewer.getByRole('button', { name: 'Save' }).click());
  expect(saved.name).toBe('mountains.jpg');
  expect(saved.content.toString('latin1')).not.toContain('GPS');
  await ben.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);

  await act(ada, 'Our hike', 'Delete for everyone');
  await ada.getByRole('dialog').getByRole('button', { name: 'Delete for everyone' }).click();
  await expect(ben.getByText('This message was deleted.')).toBeVisible();
  await expect(ben.locator('.picture')).toHaveCount(0);
});

test('a photo grows out of its preview', async ({ browser }) => {
  const [oda, per] = await Promise.all([
    signUp(browser, 'pho_oda'),
    signUp(browser, 'pho_per', { viewport: { width: 1400, height: 700 } }),
  ]);
  await befriend(oda, per, ['pho_oda', 'pho_per']);
  // So long that the preview only shows its middle, and the preview reaches out of the viewer.
  const buffer = await photo(oda, 3600);
  await attach(oda, { name: 'tower.jpg', mimeType: 'image/jpeg', buffer });
  await oda.getByRole('dialog').getByRole('button', { name: 'Send' }).click();
  const open = per.getByRole('button', { name: 'Open photo' });
  await isVisible(per.locator('.picture-frame img'));

  // Holds the movement at its start.
  const start = await open.evaluate(async (button: HTMLElement) => {
    // A real press takes the focus from the message box, where it would mean that someone types.
    (document.activeElement as HTMLElement | null)?.blur();
    button.click();
    let photo: Element | null = null;
    let movement: Animation | undefined;
    while (!movement) {
      await new Promise(requestAnimationFrame);
      photo = document.querySelector('.viewer img');
      movement = photo?.getAnimations()[0];
    }
    movement.pause();
    movement.currentTime = 0;
    const frame = document.querySelector('.picture-frame')?.getBoundingClientRect();
    const { left = 0, top = 0, width = 0, height = 0 } = frame ?? {};
    const reaches = (by: number) =>
      [
        [left + width / 2, top - by],
        [left + width / 2, top + height + by],
        [left - by, top + height / 2],
        [left + width + by, top + height / 2],
      ].map(([x = 0, y = 0]) => document.elementFromPoint(x, y) === photo);
    // The first ones are below the bar with the buttons, which lies above the photo.
    const start = { fills: reaches(-20), exceeds: reaches(5) };
    // Soon after, it passes that bar.
    movement.currentTime = 30;
    const bar = document.querySelector('.viewer-bar')?.getBoundingClientRect();
    const { left: barLeft = 0, top: barTop = 0, height: barHeight = 0 } = bar ?? {};
    const under = document.elementFromPoint(barLeft + 20, barTop + barHeight / 2);
    return { ...start, coversBar: under === photo };
  });
  expect(start, 'it starts exactly where the preview is').toEqual({
    fills: [true, true, true, true],
    exceeds: [false, false, false, false],
    coversBar: false,
  });
  const viewer = per.getByRole('dialog', { name: 'tower.jpg' });
  await viewer.getByRole('button', { name: 'Close' }).click();
  await expect(viewer, 'it closes in the middle of the movement').toHaveCount(0);

  if (isChrome) {
    await open.press('Enter');
    await isVisible(viewer.getByRole('img'));
    const count = await viewer.evaluate((one) => one.getAnimations({ subtree: true }).length);
    expect(count, 'at once with the keyboard').toBe(0);
    await viewer.getByRole('button', { name: 'Close' }).click();
  }

  await per.emulateMedia({ reducedMotion: 'reduce' });
  await open.click();
  await isVisible(viewer.getByRole('img'));
  const moving = await viewer.getByRole('img').evaluate((image) => image.getAnimations().length);
  expect(moving, 'nothing moves').toBe(0);
});

test('documents arrive unchanged, and pages are never opened', async ({ browser }) => {
  const [cat, dan] = await Promise.all([signUp(browser, 'doc_cat'), signUp(browser, 'doc_dan')]);
  await befriend(cat, dan, ['doc_cat', 'doc_dan']);
  const page = Buffer.from('<!doctype html><script>document.title = "taken over"</script>');
  const drawing = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  await attach(
    cat,
    { name: 'page.html', mimeType: 'text/html', buffer: page },
    // The name and type lie, and only the content counts.
    { name: 'drawing.png', mimeType: 'image/png', buffer: drawing },
    { name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) },
  );
  const dialog = cat.getByRole('dialog', { name: 'Send 3 files' });
  await expect(dialog.getByText('This file is empty.')).toBeVisible();
  await expect(dialog.getByText('Sent unchanged')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dan.locator('.document')).toHaveCount(2);
  await expect(dan.locator('.picture')).toHaveCount(0);
  await shot(dan, 'documents');
  const first = await save(dan, () => dan.getByRole('button', { name: /page\.html/ }).click());
  expect(first.content.equals(page)).toBe(true);
  const second = await save(dan, () => dan.getByRole('button', { name: /drawing\.png/ }).click());
  expect(second.content.equals(drawing)).toBe(true);
  await expect(dan).toHaveTitle(/AEGIS/);
});

test('videos play', async ({ browser }) => {
  test.skip(!isChrome, 'Not every browser can play WebM. Tried only in Chrome so far.');
  const [eva, fin] = await Promise.all([signUp(browser, 'vid_eva'), signUp(browser, 'vid_fin')]);
  await befriend(eva, fin, ['vid_eva', 'vid_fin']);
  await attach(eva, { name: 'square.webm', mimeType: 'video/webm', buffer: await readFile(VIDEO) });
  const dialog = eva.getByRole('dialog', { name: 'Send 1 file' });
  await expect(dialog.getByText('Sent unchanged')).toBeVisible();
  await dialog.getByRole('button', { name: 'Send' }).click();
  await isVisible(fin.locator('.picture-frame img'));
  await fin.getByRole('button', { name: /Open video/ }).click();
  await expect
    .poll(() => fin.locator('.viewer video').evaluate((one: HTMLVideoElement) => one.currentTime))
    .toBeGreaterThan(0.2);
});

test('voice messages: record, pause, throw away, send and play', async ({ browser }) => {
  test.skip(!isChrome, 'Only Chrome has a microphone for tests.');
  test.setTimeout(60_000);
  const permissions = ['microphone'];
  const [gil, han] = await Promise.all([
    signUp(browser, 'voi_gil', { permissions }),
    signUp(browser, 'voi_han', PHONE),
  ]);
  await befriend(gil, han, ['voi_gil', 'voi_han']);

  await gil.getByRole('button', { name: 'Record a voice message' }).click();
  await expect(gil.getByText('Recording', { exact: true })).toBeVisible();
  await gil.getByRole('button', { name: 'Delete recording' }).click();
  await expect(gil.getByLabel('Message to voi_han')).toBeVisible();
  await expect(gil.locator('.player')).toHaveCount(0);

  await gil.getByRole('button', { name: 'Record a voice message' }).click();
  await expect(gil.locator('.recorder-time')).toHaveText('0:02');
  await gil.getByRole('button', { name: 'Pause recording' }).click();
  await expect(gil.getByText('Paused')).toBeVisible();
  const paused = await gil.locator('.recorder-time').textContent();
  await checkBoth(gil, 'a paused recording');
  await shot(gil, 'recorder');
  await gil.waitForTimeout(1200);
  await expect(gil.locator('.recorder-time')).toHaveText(paused ?? '');
  await gil.getByRole('button', { name: 'Continue recording' }).click();
  await expect(gil.locator('.recorder-time')).toHaveText('0:04');
  await gil.getByRole('button', { name: 'Send voice message' }).click();

  const player = han.locator('.player');
  await expect(player.locator('.player-time')).toHaveText('0:04');
  await checkBoth(han, 'a voice message on a phone');
  await shot(han, 'voice-phone');
  await player.getByRole('button', { name: 'Speed 1×' }).click();
  await expect(player.getByRole('button', { name: 'Speed 1.5×' })).toBeVisible();
  // Every fade: what changes, and when it began after the last press.
  await player.evaluate((element) => {
    const fades: { what: string; after: number }[] = [];
    Object.assign(window, { fades });
    let pressed = 0;
    element.addEventListener('pointerdown', () => (pressed = performance.now()), true);
    element.addEventListener('transitionstart', ({ target }) => {
      const icon = [...element.querySelectorAll('.play > :has(.icon)')].indexOf(target as Element);
      fades.push({
        what: ['play', 'clock', 'pause'][icon] ?? (target as Element).tagName,
        after: performance.now() - pressed,
      });
    });
  });
  const fades = () =>
    han.evaluate(() => (window as unknown as { fades: { what: string; after: number }[] }).fades);
  const count = async (what: string) => (await fades()).filter((one) => one.what === what).length;
  await han.route('**/api/files/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  await player.getByRole('button', { name: 'Play' }).click();
  await expect(player.getByRole('button', { name: 'Loading' })).toBeVisible();
  await expect(player.getByRole('button', { name: 'Pause' })).toBeVisible();
  const clock = (await fades()).find(({ what }) => what === 'clock');
  expect(clock?.after, 'the clock waits').toBeGreaterThanOrEqual(300);
  await expect.poll(() => count('pause')).toBe(1);
  await expect.poll(() => count('rect'), 'the bars fade').toBeGreaterThan(0);
  const audio = player.locator('audio');
  const at = () => audio.evaluate((one: HTMLAudioElement) => one.currentTime);
  await expect.poll(at).toBeGreaterThan(0.5);
  expect(await audio.evaluate((one: HTMLAudioElement) => one.playbackRate)).toBe(1.5);
  const bar = player.locator('rect').first();
  const mayFade = () => bar.evaluate((one) => getComputedStyle(one).transitionDuration !== '0s');
  expect(await mayFade()).toBe(true);
  await player.getByRole('slider').hover({ position: { x: 20, y: 20 } });
  await han.mouse.down();
  expect(await mayFade(), 'the bars follow the slider at once').toBe(false);
  await han.mouse.up();
  await player.getByRole('button', { name: 'Pause' }).click();
  await expect(player.getByRole('button', { name: 'Play' })).toBeVisible();
  const bars = await count('rect');
  await player.getByRole('slider').fill('3000');
  await expect.poll(at).toBeCloseTo(3, 0);
  expect(await count('rect')).toBe(bars);
  await expect(player.locator('.player-time')).toHaveText('0:03');
  await player.getByRole('button', { name: 'Play' }).click();
  // At the end it is ready to be played again.
  await expect(player.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect(player.locator('.player-time')).toHaveText('0:04');
  await shot(gil, 'voice');
});

test('without a permission, recording explains what to do', async ({ browser }) => {
  test.skip(!isChrome, 'Browsers ask in different ways.');
  const ida = await signUp(browser, 'mic_ida', { permissions: [] });
  await signUp(browser, 'mic_jo');
  await openChat(ida, 'mic_jo');
  await ida.getByRole('button', { name: 'Record a voice message' }).click();
  await expect(ida.getByText('The microphone is blocked for this page.')).toBeVisible();
  await checkBoth(ida, 'a refused microphone');
  await ida.getByRole('button', { name: 'Cancel' }).click();
  await send(ida, 'Then I write');
  await expect(message(ida, 'Then I write')).toBeVisible();
});

test('a timer deletes messages from both pages', async ({ browser }) => {
  const [kim, lou] = await Promise.all([
    signUp(browser, 'tim_kim'),
    signUp(browser, 'tim_lou', PHONE),
  ]);
  await befriend(kim, lou, ['tim_kim', 'tim_lou']);
  await kim.getByRole('button', { name: 'Set a timer for messages' }).click();
  const dialog = kim.getByRole('dialog', { name: 'Set timer' });
  await checkBoth(kim, 'the timer');
  await shot(kim, 'timer');
  await dialog.getByLabel('Custom time').check();
  await dialog.getByLabel('How many').fill('2');
  await dialog.getByLabel('Unit').selectOption('seconds');
  await dialog.getByRole('button', { name: 'Set timer' }).click();
  await expect(dialog.getByRole('alert')).toContainText('between 5 seconds and one year');
  await dialog.getByLabel('How many').fill('6');
  await dialog.getByRole('button', { name: 'Set timer' }).click();
  const event = 'set new messages to disappear after 6 seconds';
  await expect(lou.getByRole('log').getByText(`tim_kim ${event}`)).toBeVisible();
  await expect(lou.getByRole('button', { name: /disappear after 6 seconds/ })).toBeVisible();
  await send(kim, 'Gone soon');
  await expect(message(lou, 'Gone soon')).toContainText('Disappears');
  await checkBoth(lou, 'a chat with a timer on a phone');
  await shot(lou, 'timer-phone');
  for (const page of [kim, lou]) {
    await expect(message(page, 'Gone soon')).toHaveCount(0, { timeout: 12_000 });
  }
  // The rest of the chat stays.
  await expect(lou.getByRole('log').getByText(`tim_kim ${event}`)).toBeVisible();
});

test('privacy: hidden previews and being online', async ({ browser }) => {
  const [mia, ned] = await Promise.all([signUp(browser, 'pri_mia'), signUp(browser, 'pri_ned')]);
  await befriend(mia, ned, ['pri_mia', 'pri_ned']);
  await send(mia, 'Only for you');
  await expect(message(ned, 'Only for you')).toBeVisible();
  const list = ned.getByRole('navigation', { name: 'Conversations' });
  await expect(list).toContainText('Only for you');
  for (const page of [mia, ned]) {
    await page.goto('/#settings-privacy');
    await page.getByLabel(/^Show contacts when I am online/).click();
    await expect(page.getByLabel(/^Show contacts when I am online/)).toBeChecked();
  }
  await ned.getByLabel(/^Show the newest message in the list/).click();
  await expect(list).not.toContainText('Only for you');
  await checkBoth(ned, 'the settings');
  await openChat(ned, 'pri_mia');
  await expect(ned.locator('.conversation-title')).toContainText('Online');
  await openChat(mia, 'pri_ned');
  await expect(mia.locator('.conversation-title')).toContainText('Online');
});
