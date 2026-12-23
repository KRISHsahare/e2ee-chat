import { type Browser, type BrowserContextOptions, type Page, expect } from '@playwright/test';

/** Opens a new, separate browser profile and signs up. */
export async function signUp(
  browser: Browser,
  username: string,
  options?: BrowserContextOptions,
): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  // Any script error or security policy violation fails the test.
  page.on('pageerror', (error) => {
    throw error;
  });
  page.on('console', (message) => {
    // The browser also logs answers such as 404, which are normal when searching for a user.
    const isHttpStatus = message.text().startsWith('Failed to load resource');
    if (message.type() === 'error' && !isHttpStatus)
      throw new Error(`${username}: ${message.text()}`);
  });
  await page.goto('/');
  await page.getByLabel('Choose a username').fill(username);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('status')).toHaveText('Connected');
  return page;
}

export async function openChat(page: Page, peer: string): Promise<void> {
  await page.getByLabel('Find someone by username').fill(peer);
  await page.getByRole('button', { name: 'Find' }).click();
  await expect(page.getByRole('heading', { name: peer, level: 2 })).toBeVisible();
}

export async function send(page: Page, text: string): Promise<void> {
  await page.getByLabel(/^Message to/).fill(text);
  await page.keyboard.press('Enter');
}

export const message = (page: Page, text: string) =>
  page.getByRole('article').filter({ hasText: text });
