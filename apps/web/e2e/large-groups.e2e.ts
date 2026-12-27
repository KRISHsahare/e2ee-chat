/** Groups of up to 50 people, on the server where they are switched on. */
import { expect, test } from '@playwright/test';
import { LINKING_ENV } from '../playwright.config.ts';
import { befriend, check, message, send, signUp } from './helpers.ts';

const ON = `http://localhost:${LINKING_ENV.SERVER_PORT}`;
const CHOICE = 'Allow up to 50 members';

test.describe('switched on', () => {
  test.use({ baseURL: ON });

  test('a small group goes on in a large one, and people can write in it', async ({ browser }) => {
    const [ada, bea] = [await signUp(browser, 'big_ada'), await signUp(browser, 'big_bea')];
    await befriend(ada, bea, ['big_ada', 'big_bea']);
    await ada.goto('/#new-group');
    await expect(ada.getByText('A group has at most 20 members')).toBeVisible();
    await check(ada, 'a new group with the choice of a large one');
    await ada.getByLabel('Group name').fill('Choir');
    await ada.getByRole('checkbox', { name: /big_bea/ }).check();
    await ada.getByRole('button', { name: /^Create/ }).click();
    await ada.getByRole('link', { name: /details/i }).click();
    await expect(ada.getByText('This group can have 20 members.')).toBeVisible();

    await ada.getByRole('link', { name: 'Start a larger one with these people' }).click();
    await expect(ada.getByLabel('Group name')).toHaveValue('Choir');
    await expect(ada.getByRole('checkbox', { name: CHOICE })).toBeChecked();
    await expect(ada.getByRole('checkbox', { name: /big_bea/ })).toBeChecked();
    await ada.setViewportSize({ width: 390, height: 844 });
    await check(ada, 'a large group on a phone');
    await ada.getByLabel('Group name').fill('Large choir');
    await ada.getByRole('button', { name: /^Create/ }).click();

    await bea.getByRole('link', { name: /Large choir/ }).click();
    await bea.getByRole('button', { name: 'Join' }).click();
    await expect(ada.getByText('big_bea joined').last()).toBeVisible();
    await send(ada, 'Room for everybody');
    await expect(message(bea, 'Room for everybody')).toBeVisible();
    // It is large already, so nothing larger is offered.
    await ada.getByRole('link', { name: /details/i }).click();
    await expect(ada.getByRole('heading', { name: '2 members' })).toBeVisible();
    await expect(ada.getByText('Start a larger one')).toHaveCount(0);
  });
});

test('a server that has not switched them on does not offer them', async ({ browser }) => {
  const page = await signUp(browser, 'big_cleo');
  await page.goto('/#new-group');
  await expect(page.getByText('A group has at most 20 members')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: CHOICE })).toHaveCount(0);
});
