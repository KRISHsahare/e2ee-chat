/** Contacts, message actions, groups and notifications, between real browser profiles. */
import { type Page, expect, test } from '@playwright/test';
import { PHONE, act, befriend, check, message, openChat, send, signUp } from './helpers.ts';

/** Kept outside the repository. Only for looking at. */
const shot = (page: Page, name: string) =>
  process.env['SHOTS']
    ? page.screenshot({ path: `${process.env['SHOTS']}/${name}.png` })
    : Promise.resolve();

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
  await ben.getByRole('dialog').getByRole('button', { name: 'Block', exact: true }).click();
  await expect(ben.getByText('You blocked ada')).toBeVisible();
  await send(ada, 'Can you hear me?');
  await expect(message(ada, 'Can you hear me?')).toContainText('You cannot exchange messages');
  await expect(message(ben, 'Can you hear me?')).toHaveCount(0);
  await ben.goto('/#contacts');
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

test('conversations: search, archive and mute', async ({ browser }) => {
  // Sending and collecting 131 messages alone took 71 seconds in WebKit on GitHub.
  test.setTimeout(150_000);
  const [hal, ivy] = await Promise.all([signUp(browser, 'hal'), signUp(browser, 'ivy')]);
  await befriend(hal, ivy, ['hal', 'ivy']);
  await send(hal, 'The needle');
  for (let n = 0; n < 130; n++) await send(hal, `Hay ${String(n)}`);
  await expect(message(ivy, 'Hay 129')).toBeVisible({ timeout: 50_000 }); // Each is saved safely, one by one.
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
    await check(jan, 'details of a group');
    await shot(jan, 'group-details');
    await jan.getByRole('button', { name: `Manage ${names[2]}` }).click();
    await jan.getByRole('button', { name: 'Remove from the group' }).click();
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

test('notifications follow the settings and hide the text', async ({ browser }) => {
  const [mia, noah] = await Promise.all([signUp(browser, 'mia'), signUp(browser, 'noah')]);
  await befriend(mia, noah, ['mia', 'noah']);
  await noah.goto('/#settings');
  await check(noah, 'settings');
  await shot(noah, 'settings');
  await send(mia, 'Private words');
  const notice = noah.locator('.notices').getByRole('button', { name: /^mia/ });
  await expect(notice).toHaveText('miaSent you a message');
  await check(noah, 'a notification');
  await shot(noah, 'notice');
  await notice.click();
  await expect(message(noah, 'Private words')).toBeVisible();

  await noah.goto('/#settings');
  await noah.getByLabel(/^Show the text of messages/).click();
  await expect(noah.getByLabel(/^Show the text of messages/)).toBeChecked(); // It is saved.
  await send(mia, 'Public words');
  await expect(notice).toHaveText('miaPublic words');
  await noah.getByRole('button', { name: 'Dismiss' }).click();
  await noah.getByLabel('Direct messages').click();
  await expect(noah.getByLabel('Direct messages')).not.toBeChecked(); // It is saved.
  await noah.reload();
  await expect(noah.getByLabel('Direct messages')).not.toBeChecked();
  await send(mia, 'Silent words');
  await expect(noah.getByRole('link', { name: /Silent words/ })).toBeVisible();
  await expect(notice).toHaveCount(0);
});
