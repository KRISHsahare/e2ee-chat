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
  setPassphrase,
  signUp,
} from './helpers.ts';

/**
 * What every operation owes the user: an answer at once, a state while it works, a result, a way
 * out of an error, and a question before something is lost. See docs/AEGIS_USER_JOURNEY_REPORT.md.
 */

const toast = (page: Page) => page.locator('.result');
const palette = (page: Page) => page.getByRole('dialog', { name: 'Go to' });

/** Holds back one request until the returned function is called. */
async function hold(page: Page, url: string): Promise<() => void> {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(url, async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

test('phones: a new user sees the first steps, and later only one line of them', async ({
  browser,
}) => {
  const [mia, ned] = await Promise.all([
    signUp(browser, 'jou_mia', PHONE),
    signUp(browser, 'jou_ned'),
  ]);
  const steps = mia.getByRole('region', { name: 'First steps' });
  await expect(steps.getByText('Set a passphrase')).toBeVisible();
  await check(mia, 'first steps on a phone');
  await openChat(mia, 'jou_ned');
  await mia.getByLabel(/^Message to/).fill('Hello');
  await mia.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(message(mia, 'Hello')).toBeVisible(); // So it is saved.
  await mia.reload();
  await mia.getByRole('link', { name: 'Back to the chats' }).click();
  await expect(mia.getByRole('link', { name: /jou_ned/ })).toBeVisible();
  await expect(steps.getByText('Set a passphrase')).toBeHidden();
  await mia.getByText('First steps (1 of 4 done)').click();
  await expect(steps.getByText('Set a passphrase')).toBeVisible();
  await ned.close();
});

test('first steps and the palette lead to the right part of the security page', async ({
  browser,
}) => {
  const page = await signUp(browser, 'jou_ola', { viewport: { width: 1200, height: 600 } });
  await page.getByRole('link', { name: 'Make one' }).click();
  const backup = page.getByRole('heading', { name: 'Backup', exact: true });
  await expect(backup).toBeFocused();
  await expect(backup).toBeInViewport();

  await page.keyboard.press('ControlOrMeta+k');
  await palette(page).getByRole('combobox').fill('passphrase');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Passphrase', exact: true })).toBeFocused();
  await setPassphraseFromHere(page);
  await page.goto('/#/');
  await expect(
    page
      .getByRole('region', { name: 'First steps' })
      .getByRole('listitem')
      .filter({ hasText: 'Set a passphrase' }),
  ).toContainText('Done');
});

async function setPassphraseFromHere(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Set a passphrase' }).click();
  await setPassphrase(page);
}

test('looking for someone shows that it works, and says when there is no connection', async ({
  browser,
}) => {
  const [pam, quin] = await Promise.all([signUp(browser, 'jou_pam'), signUp(browser, 'jou_quin')]);
  const release = await hold(pam, '**/api/users/**');
  await pam.getByLabel('Find someone by username').fill('jou_quin');
  await pam.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(pam.getByRole('button', { name: 'Looking' })).toBeVisible();
  release();
  await expect(pam.getByRole('heading', { name: 'jou_quin', level: 2 })).toBeVisible();

  await pam.context().setOffline(true);
  await pam.getByRole('button', { name: 'New chat or group' }).click();
  await pam.getByLabel('Find someone by username').fill('jou_other');
  await pam.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(pam.getByRole('alert').filter({ hasText: 'No connection' })).toBeVisible();
  await pam.context().setOffline(false);
  await quin.close();
});

test('a request is only declined after a question', async ({ browser }) => {
  const [rob, sue] = await Promise.all([signUp(browser, 'jou_rob'), signUp(browser, 'jou_sue')]);
  await openChat(rob, 'jou_sue');
  await send(rob, 'Buy this');
  await sue.goto('/#contacts');
  await sue.getByRole('button', { name: 'Decline jou_rob' }).click();
  const question = sue.getByRole('dialog', { name: 'Decline the request from jou_rob?' });
  await expect(question).toContainText('deletes');
  await check(sue, 'the question before declining');
  await question.getByRole('button', { name: 'Keep the request' }).click();
  await expect(sue.getByRole('button', { name: 'Accept jou_rob' })).toBeVisible();

  await sue.getByRole('link', { name: 'jou_rob' }).last().click();
  await sue.getByRole('button', { name: 'Decline', exact: true }).click();
  await question.getByRole('button', { name: 'Decline and delete' }).click();
  await expect(toast(sue)).toHaveText('The request from jou_rob was declined');
  await expect(sue.getByRole('link', { name: /jou_rob/ })).toHaveCount(0);
});

test('removing a contact or a member asks first', async ({ browser }) => {
  test.setTimeout(60_000);
  const [tom, uma] = await Promise.all([signUp(browser, 'jou_tom'), signUp(browser, 'jou_uma')]);
  await befriend(tom, uma, ['jou_tom', 'jou_uma']);
  await tom.goto('/#new-group');
  await tom.getByLabel('Group name').fill('Choir');
  await tom.getByLabel('jou_uma').check();
  // Twice, as with a double click.
  await tom.getByRole('button', { name: /^Create group/ }).dblclick();
  await expect(tom.getByRole('heading', { name: 'Choir', level: 2 })).toBeVisible();
  await expect(tom.locator('.sidebar').getByRole('link', { name: /Choir/ })).toHaveCount(1);

  await uma.getByRole('link', { name: /Choir/ }).click();
  await uma.getByRole('button', { name: 'Join' }).dblclick();
  await expect(uma.getByLabel('Message to Choir')).toBeVisible();
  await expect(uma.locator('.failure')).toHaveCount(0);

  await tom.getByRole('main').getByRole('link', { name: 'Details' }).click();
  await tom.getByRole('button', { name: 'Manage jou_uma' }).click();
  await tom.getByRole('button', { name: 'Remove from the group' }).click();
  const member = tom.getByRole('dialog', { name: 'Remove jou_uma from the group?' });
  await member.getByRole('button', { name: 'Keep member' }).click();
  await expect(uma.getByLabel('Message to Choir')).toBeVisible();
  await tom.getByRole('button', { name: 'Edit group' }).click();
  await tom.getByLabel('Group name').fill('  ');
  await tom.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(tom.getByText('Give the group a name.')).toBeVisible();
  await expect(tom.getByLabel('Group name')).toBeFocused();
  await tom.getByRole('button', { name: 'Cancel' }).click();

  await tom.getByRole('button', { name: 'Manage jou_uma' }).click();
  await tom.getByRole('button', { name: 'Remove from the group' }).click();
  await member.getByRole('button', { name: 'Remove member' }).click();
  await expect(uma.getByText('You are no longer in this group')).toBeVisible();

  await tom.goto('/#/jou_uma/details');
  await tom.getByRole('button', { name: 'Remove contact' }).click();
  const contact = tom.getByRole('dialog', { name: 'Remove jou_uma from your contacts?' });
  await contact.getByRole('button', { name: 'Keep contact' }).click();
  await expect(contact).toBeHidden();
  await tom.getByRole('button', { name: 'Remove contact' }).click();
  await contact.getByRole('button', { name: 'Remove contact' }).click();
  await expect(tom.getByRole('button', { name: 'Ask to be contacts' }).first()).toBeVisible();
});

test('copying, forwarding and deleting a chat say that it worked', async ({ browser }) => {
  const [vik, wes] = await Promise.all([signUp(browser, 'jou_vik'), signUp(browser, 'jou_wes')]);
  await befriend(vik, wes, ['jou_vik', 'jou_wes']);
  await send(vik, 'The blue door');
  await act(vik, 'The blue door', 'Forward');
  await vik.getByRole('dialog').getByLabel('jou_wes').check();
  await vik.getByRole('dialog').getByRole('button', { name: 'Forward' }).click();
  await expect(toast(vik)).toHaveText('Forwarded to jou_wes');
  await expect(toast(vik), 'it leaves by itself').toHaveCount(0, { timeout: 8_000 });

  await vik.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('blocked'));
  });
  const first = vik.getByRole('article').filter({ hasText: 'The blue door' }).first();
  const copy = async () => {
    await first.hover();
    await first.getByRole('button', { name: 'More about this message' }).click();
    await vik.getByRole('dialog').getByRole('button', { name: 'Copy text' }).click();
  };
  await copy();
  await expect(vik.locator('.failure')).toContainText('Copying is blocked here');
  await vik.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.resolve();
  });
  await copy();
  await expect(toast(vik)).toHaveText('Copied');
  await expect(vik.locator('.failure')).toHaveCount(0);

  await vik.goto('/#/jou_wes/details');
  await vik.getByRole('button', { name: 'Delete chat' }).click();
  await vik.getByRole('dialog').getByRole('button', { name: 'Delete chat' }).click();
  await expect(toast(vik)).toHaveText('The chat with jou_wes was deleted');

  // Still a contact, so the search and the palette have to know them.
  await vik.getByLabel('Search chats and messages').fill('wes');
  await expect(vik.locator('.sidebar').getByRole('link', { name: /jou_wes/ })).toBeVisible();
  await vik.keyboard.press('ControlOrMeta+k');
  await palette(vik).getByRole('combobox').fill('wes');
  await vik.keyboard.press('Enter');
  await expect(vik.getByRole('heading', { name: 'jou_wes', level: 2 })).toBeVisible();
});

test('a search without a result leads to looking for someone new', async ({ browser }) => {
  const page = await signUp(browser, 'jou_xia');
  await page.getByRole('button', { name: 'New chat or group' }).click(); // Closes it.
  await page.getByLabel('Search chats and messages').fill('jou_nobody');
  await page.locator('#conversations').getByRole('button', { name: 'Find someone new' }).click();
  await expect(page.getByLabel('Find someone by username')).toBeFocused();
});

test('the keyboard goes on where a button disappears', async ({ browser }) => {
  const [yan, zoe] = await Promise.all([signUp(browser, 'jou_yan'), signUp(browser, 'jou_zoe')]);
  await openChat(yan, 'jou_zoe');
  await yan.getByRole('button', { name: 'Ask to be contacts' }).click();
  await zoe.getByRole('link', { name: /jou_yan/ }).click();
  await zoe.getByRole('button', { name: 'Accept', exact: true }).focus();
  await zoe.keyboard.press('Enter');
  await expect(zoe.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
  await expect(zoe.getByLabel('Message to jou_yan')).toBeFocused();

  await zoe.goto('/#/jou_yan/details');
  await zoe.getByRole('button', { name: 'Block', exact: true }).click();
  await zoe.getByRole('dialog').getByRole('button', { name: 'Block', exact: true }).click();
  await zoe.goto('/#contacts');
  await zoe.getByRole('button', { name: 'Unblock jou_yan' }).focus();
  await zoe.keyboard.press('Enter');
  await expect(zoe.getByRole('heading', { name: 'Your contacts' })).toBeFocused();
});

test('the shortcuts are listed, and the empty page names the first one', async ({ browser }) => {
  const page = await signUp(browser, 'jou_abe');
  await expect(page.getByRole('main').getByText(/^(Ctrl|⌘) K/)).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  await palette(page).getByRole('combobox').fill('shortcuts');
  await page.keyboard.press('Enter');
  const list = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(list).toContainText('Start a new line');
  await check(page, 'the shortcuts');
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
});

test('a long recording is not thrown away by one press', async ({ browser }) => {
  test.skip(!isChrome, 'Only Chrome has a microphone for tests.');
  test.setTimeout(60_000);
  const [bea] = await Promise.all([
    signUp(browser, 'jou_bea', { permissions: ['microphone'] }),
    signUp(browser, 'jou_cal'),
  ]);
  await openChat(bea, 'jou_cal');
  await bea.getByRole('button', { name: 'Record a voice message' }).click();
  await expect(bea.locator('.recorder-time')).toHaveText('0:10', { timeout: 20_000 });
  await bea.getByRole('button', { name: 'Delete recording' }).click();
  const question = bea.getByRole('dialog', { name: 'Delete this recording?' });
  await expect(bea.getByText('Paused')).toBeAttached();
  await question.getByRole('button', { name: 'Keep it' }).click();
  await bea.getByRole('button', { name: 'Send voice message' }).click();
  await expect(bea.locator('.player')).toBeVisible();
});

test('the list of logins says when it is being read, and when it was', async ({ browser }) => {
  const page = await signUp(browser, 'jou_dov');
  await page.goto('/#security');
  const logins = page.getByRole('region', { name: 'Logins' });
  await expect(logins).toContainText('This browser');
  const release = await hold(page, '**/api/sessions');
  await logins.getByRole('button', { name: 'Check again' }).click();
  await expect(logins.getByRole('button', { name: 'Checking' })).toBeVisible();
  release();
  await expect(logins.getByRole('button', { name: 'Check again' })).toBeVisible();
  await expect(logins.getByText(/^Read at /)).toBeVisible();
});

test('forms say what is missing, and go there', async ({ browser }) => {
  const page = await signUp(browser, 'jou_eli');
  await page.goto('/#security');
  await page.getByRole('button', { name: 'Restore a backup' }).click();
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Choose the backup file' })).toBeVisible();
  await expect(page.getByLabel('Backup file')).toBeFocused();
  await page
    .getByLabel('Backup file')
    .setInputFiles({ name: 'a.aegis', mimeType: 'text/plain', buffer: Buffer.from('nothing') });
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Enter its recovery code' }),
  ).toBeVisible();
  await expect(page.getByLabel('Recovery code')).toBeFocused();

  await page.getByRole('button', { name: 'Set a passphrase' }).click();
  await page.getByLabel('New passphrase', { exact: true }).fill('four quiet green kettles');
  await page.getByLabel('New passphrase again').fill('something else');
  await page.getByRole('button', { name: 'Encrypt my data' }).click();
  await expect(page.getByLabel('New passphrase again')).toBeFocused();
  await expect(page.getByLabel('New passphrase again')).toHaveAttribute('aria-invalid', 'true');
});

/** One user, from the first visit to a mistake that is put right, without leaving the pages. */
test('a first session from sign-up to a second visit', async ({ browser }) => {
  test.setTimeout(90_000);
  const flo = await signUp(browser, 'jou_flo');
  const gus = await (await browser.newContext()).newPage();
  await gus.goto('/');

  // The first try fails, and the name is still there for the next one.
  await gus.route('**/api/register', (route) => route.abort());
  await gus.getByLabel('Choose a username').fill('jou_gus');
  await gus.getByRole('button', { name: 'Create account' }).click();
  await expect(gus.getByRole('alert').filter({ hasText: 'Check your connection' })).toBeVisible();
  await gus.unroute('**/api/register');
  await expect(gus.getByLabel('Choose a username')).toHaveValue('jou_gus');
  await gus.getByRole('button', { name: 'Create account' }).click();
  await expect(gus.getByRole('status')).toHaveText('Connected', { timeout: 15_000 });
  // It opens by itself, and before that openChat would close it.
  await expect(gus.getByLabel('Find someone by username')).toBeVisible();

  await befriend(flo, gus, ['jou_flo', 'jou_gus']);
  await flo.context().setOffline(true);
  await send(flo, 'Written offline');
  await expect(message(flo, 'Written offline')).toBeVisible();
  await flo.context().setOffline(false);
  await expect(message(gus, 'Written offline')).toBeVisible({ timeout: 20_000 });

  await flo.locator('input[type=file]').setInputFiles({
    name: 'plan.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('The plan'),
  });
  await flo.getByRole('button', { name: 'Send 1 file' }).click();
  await expect(gus.getByText('plan.txt')).toBeVisible();

  await flo.reload();
  await expect(message(flo, 'Written offline')).toBeVisible();
});

test('a notice does not close while the keyboard or the mouse is on it', async ({ browser }) => {
  test.setTimeout(60_000);
  const [hal, ivy] = await Promise.all([signUp(browser, 'jou_hal'), signUp(browser, 'jou_ivy')]);
  await hal.goto('/#contacts');
  await openChat(ivy, 'jou_hal');
  await send(ivy, 'Hello');
  const notice = hal.locator('.notices li');
  await notice.getByRole('button', { name: 'Dismiss' }).focus();
  await hal.waitForTimeout(9_000); // Longer than a notice stays.
  await expect(notice.getByRole('button', { name: 'Dismiss' })).toBeFocused();
  await hal.getByLabel('Search chats and messages').focus();
  await expect(notice).toHaveCount(0);
});

test('a chat says when the server does not know about a block yet', async ({ browser }) => {
  const [jim, kat] = await Promise.all([signUp(browser, 'jou_jim'), signUp(browser, 'jou_kat')]);
  await befriend(jim, kat, ['jou_jim', 'jou_kat']);
  await jim.getByRole('main').getByRole('link', { name: 'Details' }).click();
  await jim.context().setOffline(true);
  await jim.getByRole('button', { name: 'Block', exact: true }).click();
  await jim.getByRole('dialog').getByRole('button', { name: 'Block', exact: true }).click();
  const bar = jim.locator('.chat-bar');
  await expect(bar).toContainText('The server learns about this as soon as you are online.');
  await jim.context().setOffline(false);
  await expect(bar).toContainText('You cannot write to each other.', { timeout: 20_000 });
});

test('after signing up, the keyboard is where the first step is', async ({ browser }) => {
  const [zoe] = [await signUp(browser, 'jou_key'), await signUp(browser, 'jou_kim')];
  await expect(zoe.getByLabel('Find someone by username')).toBeFocused();
  await zoe.keyboard.type('jou_kim');
  await zoe.keyboard.press('Enter');
  await expect(zoe.getByRole('heading', { name: 'jou_kim' })).toBeVisible();

  const phone = await signUp(browser, 'jou_kai', PHONE);
  await expect(phone.getByLabel('Find someone by username')).toBeVisible();
  await expect(phone.getByLabel('Find someone by username')).not.toBeFocused();
});

test('a message that the server cannot store says why it waits, and goes out later', async ({
  browser,
}) => {
  const [una, uwe] = await Promise.all([signUp(browser, 'jou_una'), signUp(browser, 'jou_uwe')]);
  await openChat(una, 'jou_uwe');
  // Answers like a server without room, which a test cannot be for only one user.
  let isFull = true;
  await una.routeWebSocket(/./, (page) => {
    const server = page.connectToServer();
    page.onMessage((data) => {
      const { type, ref } = JSON.parse(data as string) as { type: string; ref?: string };
      if (type !== 'send' || !isFull) server.send(data);
      else page.send(JSON.stringify({ type: 'error', ref, error: 'internal_error' }));
    });
  });
  await una.reload();
  await expect(una.getByLabel('Message to jou_uwe')).toBeVisible();
  await una.getByLabel('Message to jou_uwe').fill('No room');
  await una.keyboard.press('Enter');
  await expect(message(una, 'No room')).toContainText('The server cannot take it now');
  await check(una, 'a message that waits for the server');
  isFull = false;
  await expect(message(una, 'No room')).toContainText(/Sent|Delivered/, { timeout: 25_000 });
  await expect(message(una, 'No room')).not.toContainText('cannot take it');
  await expect(uwe.getByRole('link', { name: /jou_una/ })).toBeVisible();
});
