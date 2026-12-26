/** Contacts, message actions, groups and notifications, between real browser profiles. */
import { type Page, expect, test } from '@playwright/test';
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

// Otherwise the pages of all tests stay open until the end, which slows the later ones down.
test.afterEach(({ browser }) => Promise.all(browser.contexts().map((context) => context.close())));

test('contacts: ask, accept, see the profile, block and unblock', async ({ browser }) => {
  const [ada, ben] = await Promise.all([signUp(browser, 'ada'), signUp(browser, 'ben')]);
  await ada.goto('/#settings');
  await ada.getByLabel('Name', { exact: true }).fill('Ada L.');
  await ada.getByLabel('About you').fill('Likes engines');
  await ada.getByRole('button', { name: 'Save profile' }).click();
  await expect(ada.getByText('Saved')).toBeVisible();

  await openChat(ada, 'ben');
  await ada.getByRole('button', { name: 'Ask to be contacts' }).click();
  await expect(ben.getByRole('button', { name: /ada Wants to contact you/ })).toBeVisible();
  await expect(ben.getByRole('link', { name: 'Contacts 1 new' })).toBeVisible();
  await ben.getByRole('link', { name: /Request: ada asked/ }).click();
  await expect(ben.getByRole('heading', { name: 'ada wants to contact you' })).toBeVisible();
  await check(ben, 'a request');
  await shot(ben, 'request');
  await ben.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(ada.getByRole('log').getByText('ben accepted your request')).toBeVisible();
  await ben.getByRole('main').getByRole('link', { name: 'Details' }).click();
  await expect(ben.getByText('Calls themselves “Ada L.”')).toBeVisible();
  await check(ben, 'details of a contact');
  await shot(ben, 'details');

  await ben.getByRole('button', { name: 'Block', exact: true }).click();
  const blocked = ben.waitForResponse(/\/api\/blocks\/ada$/);
  await ben.getByRole('dialog').getByRole('button', { name: 'Block', exact: true }).click();
  await expect(ben.getByText('You blocked ada')).toBeVisible();
  await blocked; // The page shows it before the server knows.
  await send(ada, 'Can you hear me?');
  await expect(message(ada, 'Can you hear me?')).toContainText('You cannot exchange messages');
  await expect(message(ben, 'Can you hear me?')).toHaveCount(0);
  await ben.goto('/#contacts');
  await expect(ben.getByRole('heading', { name: 'Contacts', level: 2 })).toBeVisible();
  await check(ben, 'contacts');
  await shot(ben, 'contacts');
  // The server has to know before the message is sent again.
  const unblocked = ben.waitForResponse(/\/api\/blocks\/ada$/);
  await ben.getByRole('button', { name: 'Unblock ada' }).click();
  await unblocked;
  await ada.getByRole('button', { name: 'Send again' }).click();
  await expect(ben.getByRole('link', { name: /Can you hear me\?/ })).toBeVisible();
});

test('a declined request disappears, and nothing more arrives', async ({ browser }) => {
  const [cleo, dan] = await Promise.all([signUp(browser, 'cleo'), signUp(browser, 'dan')]);
  await openChat(cleo, 'dan');
  await send(cleo, 'Buy this');
  await dan.getByRole('link', { name: /Buy this/ }).click();
  await dan.getByRole('button', { name: 'Decline' }).click();
  await dan.getByRole('button', { name: 'Decline and delete' }).click();
  await expect(dan.getByRole('heading', { name: 'Start your first chat' })).toBeVisible();
  await expect(message(cleo, 'Buy this')).toContainText('Delivered'); // But not read.
  await send(cleo, 'And this');
  await expect(message(cleo, 'And this')).toContainText('Sent');
  await expect(dan.getByRole('link', { name: /cleo/ })).toHaveCount(0);
});

test('messages: reply, react, edit, pin, forward, delete, typing and read', async ({ browser }) => {
  test.setTimeout(60_000);
  const [eli, fay, gus] = await Promise.all([
    signUp(browser, 'eli'),
    signUp(browser, 'fay'),
    signUp(browser, 'gus'),
  ]);
  await befriend(eli, fay, ['eli', 'fay']);
  await befriend(gus, fay, ['gus', 'fay']);
  await openChat(fay, 'eli');

  await eli.getByLabel('Message to fay').pressSequentially('Shall we meet');
  await expect(fay.getByText('eli is writing')).toBeVisible();
  await eli.keyboard.press('Enter');
  await expect(message(eli, 'Shall we meet')).toContainText('Read');

  await act(fay, 'Shall we meet', 'Reply');
  await expect(fay.getByText('Reply to eli', { exact: true })).toBeVisible();
  await expect(fay.getByLabel('Message to eli')).toBeFocused();
  await fay.keyboard.type('Yes, at six');
  await fay.keyboard.press('Enter');
  await expect(message(eli, 'Yes, at six')).toContainText('Shall we meet');
  await expect(fay.getByText('Reply to eli', { exact: true })).toHaveCount(0);

  await act(eli, 'Yes, at six', '🎉');
  await expect(fay.getByRole('button', { name: '🎉 from eli' })).toBeVisible();
  await act(eli, 'Shall we meet', 'Edit');
  await expect(eli.getByLabel('Edit your message')).toHaveValue('Shall we meet');
  await eli.getByLabel('Edit your message').fill('Shall we meet today?');
  await eli.keyboard.press('Enter');
  await expect(fay.getByText('Shall we meet today?', { exact: true }).first()).toBeVisible();
  await expect(message(fay, 'Shall we meet today?').first()).toContainText('Edited');
  await act(fay, 'Shall we meet today?', 'Pin for everyone');
  await expect(eli.getByRole('button', { name: /^Pinned / })).toBeVisible();
  await check(eli, 'a chat with everything');
  await shot(eli, 'chat');
  const article = message(eli, 'Yes, at six').last();
  await article.hover();
  await article.getByRole('button', { name: 'More about this message' }).click();
  await check(eli, 'the actions of a message');
  await shot(eli, 'actions');
  await eli.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(article.getByRole('button', { name: 'More about this message' })).toBeFocused();

  await act(fay, 'Yes, at six', 'Forward');
  await fay.getByRole('dialog').getByLabel('gus').check();
  await check(fay, 'forwarding');
  await shot(fay, 'forward');
  await fay.getByRole('dialog').getByRole('button', { name: 'Forward', exact: true }).click();
  await expect(message(gus, 'Yes, at six')).toContainText('Forwarded');

  const first = message(eli, 'Shall we meet today?').first();
  await first.hover();
  await first.getByRole('button', { name: 'More about this message' }).click();
  await eli.getByRole('button', { name: 'Delete for everyone' }).click();
  await eli.getByRole('button', { name: 'Delete for everyone' }).click();
  await expect(fay.getByText('This message was deleted.')).toBeVisible();
  await expect(fay.getByText('Shall we meet today?')).toHaveCount(0);
});

test('the reply bar rises out of the message box', async ({ browser }) => {
  const [lea, moe] = await Promise.all([signUp(browser, 'lea'), signUp(browser, 'moe')]);
  await befriend(lea, moe, ['lea', 'moe']);
  await send(moe, 'Tea?');
  await send(moe, 'Or coffee?');
  await expect(message(lea, 'Or coffee?')).toBeVisible();

  // Looks at the frame after the press.
  const reply = (text: string) =>
    message(lea, text).evaluate(async (article) => {
      article.querySelector<HTMLElement>('.reply-button')?.click();
      await new Promise(requestAnimationFrame);
      const bar = document.querySelector('.composer-context');
      if (!bar) return undefined;
      const moving = bar
        .getAnimations()
        .map((one) => (one as CSSTransition).transitionProperty)
        .sort();
      return { moving, isFocused: document.activeElement?.id === 'message' };
    });
  const bar = lea.locator('.composer-context');
  expect(await reply('Tea?')).toEqual({ moving: ['opacity', 'transform'], isFocused: true });
  await expect(bar).toContainText('Tea?');
  await bar.evaluate((element) => Promise.all(element.getAnimations().map((one) => one.finished)));
  expect(await reply('Or coffee?'), 'only the text changes').toMatchObject({ moving: [] });
  await expect(bar).toContainText('Or coffee?');
  await lea.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);

  await lea.emulateMedia({ reducedMotion: 'reduce' });
  expect(await reply('Tea?'), 'it only fades').toMatchObject({ moving: ['opacity'] });
});

test('phones: swiping a message to the right replies to it', async ({ browser }) => {
  test.skip(!isChrome, 'Only Chrome can be sent real touches');
  const [ada, ben] = await Promise.all([
    signUp(browser, 'swipe_ada', PHONE),
    signUp(browser, 'swipe_ben'),
  ]);
  await openChat(ben, 'swipe_ada');
  await send(ben, 'Swipe me');
  await ada.getByRole('link', { name: /swipe_ben/ }).click();
  const article = message(ada, 'Swipe me');
  await expect(article).toBeVisible();
  const reply = ada.getByText('Reply to swipe_ben', { exact: true });
  const place = async () => (await article.boundingBox())?.x ?? NaN;
  const start = await place();

  const session = await ada.context().newCDPSession(ada);
  const touch = (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    x = 0,
    y = 0,
    timestamp = Date.now() / 1000,
  ) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      timestamp,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  /** Moves in steps of 10 pixels and does not let go. */
  const drag = async (dx: number, dy = 0, fromX = 60) => {
    const box = await article.locator('.message-text').boundingBox();
    const y = (box?.y ?? 0) + (box?.height ?? 0) / 2;
    await touch('touchStart', fromX, y);
    const steps = Math.max(Math.abs(dx), Math.abs(dy)) / 10;
    for (let step = 1; step <= steps; step += 1) {
      await touch('touchMove', fromX + (dx * step) / steps, y + (dy * step) / steps);
    }
  };

  // It follows the finger, minus the first pixels. Short and slow is not enough.
  await drag(50);
  await expect.poll(place).toBeCloseTo(start + 40, 0);
  const icon = article.locator('.swipe-icon');
  await expect(icon).toHaveCSS('opacity', /^0\.7/);
  await ada.waitForTimeout(150); // Holding still is not a flick.
  await touch('touchEnd');
  await expect.poll(place).toBe(start);
  await expect(icon).toHaveCSS('opacity', '0');
  await expect(reply).toHaveCount(0);

  // The other way, up and from the edge do nothing.
  for (const [dx, dy, fromX] of [
    [-50, 0, 120],
    [0, -100, 60],
    [150, 0, 20],
  ] as const) {
    await drag(dx, dy, fromX);
    expect(await place()).toBe(start);
    await touch('touchEnd');
    await expect(reply).toHaveCount(0);
  }

  // A fast flick is enough, even over a short distance.
  const { y = 0 } = (await article.locator('.message-text').boundingBox()) ?? {};
  const now = Date.now() / 1000;
  await touch('touchStart', 60, y + 5, now);
  for (let step = 1; step <= 4; step += 1) {
    await touch('touchMove', 60 + 12 * step, y + 5, now + step / 100);
  }
  await touch('touchEnd', 0, 0, now + 0.045);
  await expect(reply).toBeVisible();
  await ada.keyboard.press('Escape'); // Chrome ignores a tap right after a flick.
  await expect(reply).toHaveCount(0);

  await drag(100);
  await check(ada, 'a swiped message');
  await shot(ada, 'swipe');
  await touch('touchEnd');
  await expect(reply).toBeVisible();
  await expect(ada.getByLabel('Message to swipe_ben')).toBeFocused();
  await expect.poll(place).toBe(start);
  await ada.getByLabel('Message to swipe_ben').fill('Swiped');
  await ada.getByRole('button', { name: 'Send', exact: true }).tap();
  await expect(message(ben, 'Swiped').locator('.quote')).toContainText('Swipe me');

  // Not possible for a deleted message, whose box stays where it is.
  await act(ben, 'Swipe me', 'Delete for everyone');
  await ben.getByRole('dialog').getByRole('button', { name: 'Delete for everyone' }).click();
  const deleted = message(ada, 'This message was deleted').first();
  await expect(deleted).toBeVisible();
  await expect(deleted.locator('.swipe-icon')).toHaveCount(0);
});

test('conversations: search, archive and mute', async ({ browser }) => {
  // Sending and collecting 131 messages alone took 71 seconds in WebKit on GitHub.
  test.setTimeout(150_000);
  const [hal, ivy] = await Promise.all([signUp(browser, 'hal'), signUp(browser, 'ivy')]);
  await befriend(hal, ivy, ['hal', 'ivy']);
  await send(hal, 'The needle');
  // The full stop keeps "Hay 12" at 9:05 from being taken for "Hay 129".
  for (let n = 0; n < 130; n++) await send(hal, `Hay ${String(n)}.`);
  await expect(message(ivy, 'Hay 129.')).toBeVisible({ timeout: 50_000 }); // Each is saved safely, one by one.
  await ivy.goto('/#/');
  await ivy.getByLabel('Search chats and messages').fill('NEEDLE');
  await expect(ivy.getByText('0 chats and 1 message found')).toBeVisible();
  await check(ivy, 'search results');
  await ivy.getByRole('link', { name: /The needle/ }).click();
  await expect(message(ivy, 'The needle')).toBeInViewport(); // Older than the first page.
  await expect(message(ivy, 'The needle')).toBeFocused();
  await ivy.getByLabel('Search chats and messages').fill('');

  await ivy.getByRole('main').getByRole('link', { name: 'Details' }).click();
  await ivy.getByRole('button', { name: 'Mute always' }).click();
  await ivy.getByRole('button', { name: 'Archive chat' }).click();
  await ivy.goto('/#/');
  const list = ivy.getByRole('navigation', { name: 'Conversations' });
  await expect(list.getByRole('link')).toHaveCount(0);
  await send(hal, 'Quiet please');
  await list.getByText('Archived (1)').click();
  await expect(list.getByRole('link', { name: /Muted .*Quiet please/ })).toBeVisible();
  await expect(ivy.getByRole('button', { name: /^hal/ })).toHaveCount(0);
});

for (const [size, options] of [
  ['wide', {}],
  ['phone', PHONE],
] as const) {
  test(`groups: create, join, talk, remove (${size})`, async ({ browser }) => {
    test.setTimeout(60_000);
    const names = ['jan', 'kim', 'leo'].map((name) => `${name}_${size}`) as [
      string,
      string,
      string,
    ];
    const [jan, kim, leo] = await Promise.all([
      signUp(browser, names[0]),
      signUp(browser, names[1], options),
      signUp(browser, names[2]),
    ]);
    await befriend(jan, leo, [names[0], names[2]]);
    await befriend(jan, kim, [names[0], names[1]]);
    await kim.goto('/#/');

    await jan.goto('/#new-group');
    await jan.getByLabel('Group name').fill('Hiking');
    await jan.getByRole('button', { name: 'Create group' }).click();
    await expect(jan.getByText('Choose at least one contact.')).toBeVisible();
    await jan.getByLabel(names[1]).check();
    await jan.getByLabel(names[2]).check();
    await check(jan, 'new group');
    await shot(jan, 'new-group');
    await jan.getByRole('button', { name: 'Create group' }).click();
    await expect(jan.getByRole('heading', { name: 'Hiking', level: 2 })).toBeVisible();

    await kim.getByRole('link', { name: /Hiking/ }).click();
    await expect(kim.getByRole('heading', { name: 'Hiking', level: 2 })).toBeVisible();
    await check(kim, 'an invitation');
    await shot(kim, `invitation-${size}`);
    await kim.getByRole('button', { name: 'Join' }).click();
    await leo.getByRole('link', { name: /Hiking/ }).click();
    await leo.getByRole('button', { name: 'Join' }).click();
    await expect(jan.getByRole('log').getByText(`${names[2]} joined`)).toBeVisible();
    await expect(kim.getByRole('log').getByText(`${names[2]} joined`)).toBeVisible();

    const input = kim.getByLabel('Message to Hiking');
    await input.fill('Boots or trainers?');
    await kim.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(message(jan, 'Boots or trainers?')).toContainText(names[1]);
    await expect(message(leo, 'Boots or trainers?')).toBeVisible();
    await expect(message(kim, 'Boots or trainers?')).toContainText('Read');
    await send(leo, 'Boots');
    await expect(message(kim, 'Boots').last()).toContainText(names[2]);
    await check(kim, 'a group');
    await shot(kim, `group-${size}`);

    await jan.getByRole('main').getByRole('link', { name: 'Details' }).click();
    await expect(jan.getByRole('heading', { name: 'Details', level: 2 })).toBeVisible();
    await check(jan, 'details of a group');
    await shot(jan, 'group-details');
    await jan.getByRole('button', { name: `Manage ${names[2]}` }).click();
    await jan.getByRole('button', { name: 'Remove from the group' }).click();
    await jan.getByRole('button', { name: 'Remove member' }).click();
    await expect(leo.getByText('You are no longer in this group')).toBeVisible();
    await send(jan, 'Without Leo');
    await expect(message(kim, 'Without Leo')).toBeVisible();
    await expect(message(leo, 'Without Leo')).toHaveCount(0);

    await jan.getByRole('button', { name: 'Edit group' }).click();
    await jan.getByLabel('Group name').fill('Hiking club');
    await jan.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(kim.getByRole('heading', { name: 'Hiking club', level: 2 })).toBeVisible();
    await leo.reload(); // Everything is stored.
    await expect(leo.getByRole('heading', { name: 'Hiking', level: 2 })).toBeVisible();
    await expect(message(leo, 'Boots or trainers?')).toBeVisible();
  });
}

test('the chat stays calm while messages arrive and are sent', async ({ browser }) => {
  const viewport = { width: 1000, height: 420 };
  const [ivo, jan] = await Promise.all([
    signUp(browser, 'ivo', { viewport }),
    signUp(browser, 'jan', { viewport }),
  ]);
  await befriend(ivo, jan, ['ivo', 'jan']);

  // Looks at every frame, from now on until the next call.
  const watch = (page: Page) =>
    page.evaluate(() => {
      const seen = {
        faded: new Set<string>(),
        tops: [] as number[],
        steps: [] as { status: string; width: number; colour: string }[],
      };
      const view = window as unknown as { seen: typeof seen };
      const before = view.seen as typeof seen | undefined;
      view.seen = seen;
      const look = () => {
        if (view.seen !== seen) return;
        for (const { effect } of document.getAnimations()) {
          const target = effect instanceof KeyframeEffect ? effect.target : null;
          if (!target?.matches('.entry')) continue;
          seen.faded.add(target.querySelector('.message-text')?.textContent ?? '');
        }
        const messages = [...document.querySelectorAll('.message')];
        seen.tops.push(messages[0]?.getBoundingClientRect().top ?? 0);
        const newest = messages.at(-1);
        const body = newest?.querySelector('.message-body');
        if (body && newest?.matches('.from-us')) {
          seen.steps.push({
            status: newest.querySelector('.message-status-text')?.textContent ?? '',
            width: body.getBoundingClientRect().width,
            colour: getComputedStyle(body).backgroundColor,
          });
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
      return before && { ...before, faded: [...before.faded] };
    });

  const settled = () =>
    expect.poll(() => ivo.evaluate(() => document.getAnimations().length)).toBe(0);
  await send(jan, 'First');
  await expect(message(ivo, 'First')).toBeVisible();
  await settled();
  await watch(ivo);
  await send(ivo, 'Answer');
  await expect(message(ivo, 'Answer')).toContainText('Read');
  const sent = await watch(ivo);
  expect(sent?.faded, 'our own message is there at once').toEqual([]);
  const widths = new Set(sent?.steps.map(({ width }) => width));
  expect(widths.size, 'the status does not change the width').toBe(1);

  await send(jan, 'Second');
  await send(jan, 'Third');
  await expect(message(ivo, 'Third')).toBeVisible();
  await settled();
  const arrived = await watch(ivo);
  expect(arrived?.faded, 'only the first of a group fades in').toEqual(['Second']);
  const tops = arrived?.tops ?? [];
  expect(tops, 'the others only move up').toEqual([...tops].sort((a, b) => b - a));

  await ivo.goto('/#settings');
  await openChat(ivo, 'jan');
  await expect(message(ivo, 'Third')).toBeVisible();
  // Ends the group of jan, and is long enough to scroll.
  await send(ivo, Array.from({ length: 30 }, () => 'Line').join('\n'));
  await expect(message(ivo, 'Line')).toContainText('Read');
  await ivo.locator('.scroller').evaluate((scroller) => {
    scroller.scrollTop = -200;
  });
  await send(jan, 'Fourth');
  await expect(message(ivo, 'Fourth')).toHaveCount(1);
  const quiet = await watch(ivo);
  expect(quiet?.faded, 'nothing fades in an opened chat or while reading').toEqual([]);

  // Nothing leaves the browser from now on, so this stays on its way.
  await ivo.evaluate(() => {
    WebSocket.prototype.send = () => undefined;
  });
  await send(ivo, 'Slow');
  await expect(message(ivo, 'Slow')).toContainText('Sending');
  const colour = message(ivo, 'Slow').locator('.message-body');
  const pale = await colour.evaluate(async (body) => {
    await Promise.all(body.getAnimations().map((one) => one.finished));
    return getComputedStyle(body).backgroundColor;
  });
  const slow = (await watch(ivo))?.steps.filter(({ status }) => status === 'Sending') ?? [];
  expect(slow[0]?.colour, 'it starts in the colour of a sent message').toBe(
    sent?.steps.at(-1)?.colour,
  );
  expect(pale, 'and becomes pale').not.toBe(slow[0]?.colour);
});

test('a new reaction fades in on the edge of the message', async ({ browser }) => {
  const [kim, leo] = await Promise.all([
    signUp(browser, 'rea_kim', { viewport: { width: 320, height: 640 } }),
    signUp(browser, 'rea_leo'),
  ]);
  await befriend(kim, leo, ['rea_kim', 'rea_leo']);
  await send(kim, 'Older');
  await send(kim, 'Shall we meet at the station');
  await expect(message(kim, 'station')).toContainText('Read');
  await kim.evaluate(() => {
    const faded = new Set<string>();
    Object.assign(window, { faded });
    const look = () => {
      for (const { effect } of document.getAnimations()) {
        if (!(effect instanceof KeyframeEffect) || !effect.target?.matches('.reactions > li'))
          continue;
        // Its time and curve come from the design tokens, which the build writes differently.
        const { duration, easing } = effect.getTiming();
        if (duration !== 180 || easing !== 'cubic-bezier(0.23, 1, 0.32, 1)')
          faded.add(`wrong timing: ${String(duration)} ${String(easing)}`);
        faded.add(
          `${effect.target.textContent} ${String(effect.getKeyframes()[0]?.['transform'])}`,
        );
      }
      requestAnimationFrame(look);
    };
    look();
  });
  const faded = () => kim.evaluate(() => [...(window as unknown as { faded: string[] }).faded]);
  const chip = (emoji: string) => message(kim, 'station').getByRole('button', { name: emoji });
  const top = () => message(kim, 'Older').evaluate((one) => one.getBoundingClientRect().top);

  const before = await top();
  await act(leo, 'station', '👍');
  await expect(chip('👍')).toBeVisible();
  // It is noticed only with the next frame.
  await expect.poll(faded).toEqual([expect.stringMatching(/👍.*scale/u)]);
  expect(before - (await top()), 'the others hardly move').toBeLessThan(20);
  const hidden = await message(kim, 'station').evaluate((one) => {
    const bottom = (selector: string) =>
      one.querySelector(selector)?.getBoundingClientRect().bottom ?? 0;
    const start = one.querySelector('.reactions')?.getBoundingClientRect().top ?? 0;
    return { edge: bottom('.message-body') - start, time: bottom('.message-meta') - start };
  });
  expect(hidden.edge, 'it sits on the edge').toBeGreaterThan(0);
  expect(hidden.time, 'and does not cover the time').toBeLessThanOrEqual(0.5);
  await shot(kim, 'reaction-narrow');

  // One more of the same, and our own ones, are there at once.
  await chip('👍').click();
  await expect(chip('👍')).toContainText('2');
  await act(kim, 'station', '❤️');
  await expect(chip('❤️')).toBeVisible();
  await act(leo, 'station', '❤️');
  await expect(chip('❤️')).toContainText('2');
  expect(await faded()).toHaveLength(1);

  await kim.getByRole('link', { name: 'Back to the chats' }).click();
  await openChat(kim, 'rea_leo');
  await expect(chip('❤️')).toBeVisible();
  expect(await faded(), 'nothing fades in an opened chat').toHaveLength(1);

  await kim.emulateMedia({ reducedMotion: 'reduce' });
  await act(leo, 'station', '👍');
  await expect(chip('👍')).toBeVisible();
  const last = async () => (await faded()).slice(1);
  await expect.poll(last, 'only a fade').toEqual([expect.not.stringContaining('scale')]);
  await check(kim, 'reactions');
});

test('notifications leave the way they came, and the others close the gap', async ({ browser }) => {
  const [una, viv, wyn] = await Promise.all(
    ['una', 'viv', 'wyn'].map((name) => signUp(browser, name)),
  );
  if (!una || !viv || !wyn) throw new Error('Nobody signed up');
  await una.goto('/#settings');
  for (const page of [viv, wyn]) {
    await openChat(page, 'una');
    await send(page, 'Hello');
    await expect(una.locator('.notices > li')).toHaveCount(page === viv ? 1 : 2);
  }
  // A second message changes nothing about the order.
  await send(viv, 'Hello again');
  // If it arrived after the notice was dismissed, there would be a new one.
  await expect(message(viv, 'Hello again')).toContainText('Delivered');
  await expect(una.getByRole('button', { name: /^viv|^wyn/ })).toHaveText([/^viv/, /^wyn/]);
  await una.evaluate(() => Promise.all(document.getAnimations().map((one) => one.finished)));

  // Looks at the first frame after the press, and then at the end.
  const dismissFirst = (page: Page, clicks = 1) =>
    page.evaluate(async (clicks) => {
      const top = (item?: Element) => Math.round(item?.getBoundingClientRect().top ?? 0);
      const [first, second] = document.querySelectorAll('.notices > li');
      const before = [top(first), top(second)];
      // With 0, it is the keyboard.
      first
        ?.querySelector('.icon-button')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: clicks }));
      await new Promise(requestAnimationFrame);
      const copies = document.querySelectorAll('.notices > [inert]').length;
      const during = top(second);
      await Promise.all(document.getAnimations().map((one) => one.finished));
      const focused = second?.contains(document.activeElement);
      return { before, during, after: top(second), copies, focused };
    }, clicks);
  const { before, during, after, ...rest } = await dismissFirst(una);
  expect(rest).toEqual({ copies: 1, focused: true });
  // The copy is removed after the animation has ended.
  await expect(una.locator('.notices > li')).toHaveCount(1);
  expect(during, 'it slides instead of jumping').toBeGreaterThan(after + 20);
  expect(after).toBe(before[0]);

  await send(viv, 'With the keyboard');
  await expect(una.locator('.notices > li')).toHaveCount(2);
  await una.evaluate(() => Promise.all(document.getAnimations().map((one) => one.finished)));
  const quick = await dismissFirst(una, 0);
  expect({ ...quick, during: quick.after }, 'gone at once').toMatchObject({
    during: quick.during,
    copies: 0,
    focused: true,
  });

  await una.emulateMedia({ reducedMotion: 'reduce' });
  await send(wyn, 'Once more');
  await expect(una.locator('.notices > li')).toHaveCount(2);
  await una.evaluate(() => Promise.all(document.getAnimations().map((one) => one.finished)));
  const calm = await dismissFirst(una);
  expect(calm.during, 'nothing slides').toBe(calm.after);
  expect(calm.copies).toBe(1);
  await expect(una.locator('.notices > li')).toHaveCount(1);
});

test('notifications follow the settings and hide the text', async ({ browser }) => {
  const [mia, noah] = await Promise.all([signUp(browser, 'mia'), signUp(browser, 'noah')]);
  await befriend(mia, noah, ['mia', 'noah']);
  await noah.goto('/#settings');
  await expect(noah.getByRole('heading', { name: 'Settings', level: 2 })).toBeVisible();
  await check(noah, 'settings');
  await shot(noah, 'settings');
  await send(mia, 'Private words');
  const notice = noah.locator('.notices').getByRole('button', { name: /^mia/ });
  await expect(notice).toHaveText('miaSent you a message');
  await check(noah, 'a notification');
  await shot(noah, 'notice');
  await notice.click();
  await expect(message(noah, 'Private words')).toBeVisible();
  // Its copy has left too, so the next one is alone.
  await expect(noah.locator('.notices > li')).toHaveCount(0);

  await noah.goto('/#settings-preferences');
  await noah.getByLabel(/^Show the text of messages/).click();
  await expect(noah.getByLabel(/^Show the text of messages/)).toBeChecked(); // It is saved.
  await send(mia, 'Public words');
  await expect(notice).toHaveText('miaPublic words');
  await noah.getByRole('button', { name: 'Dismiss' }).click();
  await noah.getByLabel('Direct messages').click();
  // It changes as soon as it is saved.
  await expect(noah.getByLabel('Direct messages')).not.toBeChecked();
  await noah.reload();
  await expect(noah.getByLabel('Direct messages')).not.toBeChecked();
  await send(mia, 'Silent words');
  await expect(noah.getByRole('link', { name: /Silent words/ })).toBeVisible();
  await expect(notice).toHaveCount(0);
});
