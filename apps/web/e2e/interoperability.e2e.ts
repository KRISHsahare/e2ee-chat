/**
 * The same chat client in the browser and in Node.js. Their crypto comes from different projects
 * (BoringSSL in Chrome, NSS in Firefox, OpenSSL in Node.js), so both have to follow the standards.
 */
import 'fake-indexeddb/auto';
import { expect, test } from '@playwright/test';
import { WebSocket as NodeWebSocket } from 'ws';
import { ChatClient } from '../src/client/chat-client.ts';
import { ARRIVED, message, openChat, send, signUp } from './helpers.ts';

// Otherwise the pages of all tests stay open until the end, which slows the later ones down.
test.afterEach(({ browser }) => Promise.all(browser.contexts().map((context) => context.close())));

test('a browser and Node.js understand each other', async ({ browser, baseURL }) => {
  if (baseURL === undefined) throw new Error('No address');
  let cookie = '';
  const node = await ChatClient.open({
    username: 'node_js',
    serverUrl: baseURL,
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set('Origin', baseURL);
      headers.set('Cookie', cookie);
      const response = await fetch(input, { ...init, headers });
      cookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? cookie;
      return response;
    },
    createSocket: (url) =>
      new NodeWebSocket(url, {
        headers: { Origin: baseURL, Cookie: cookie },
      }) as unknown as WebSocket,
  });
  try {
    await node.signUp();
    node.start();
    const page = await signUp(browser, 'in_browser');
    await openChat(page, 'node_js');
    await send(page, 'Written in a browser 👋');
    const texts = async () => (await node.messages('in_browser', 100)).map(({ text }) => text);
    await expect.poll(texts).toContain('Written in a browser 👋');

    await node.addContact('in_browser');
    // Several turns, so that both sides also use new ratchet keys from the other.
    for (const round of ['one', 'two', 'three']) {
      await node.send('in_browser', `Node ${round}`);
      await expect(message(page, `Node ${round}`)).toBeVisible();
      await send(page, `Browser ${round}`);
      await expect.poll(texts).toContain(`Browser ${round}`);
      await expect(message(page, `Browser ${round}`)).toContainText(ARRIVED);
    }

    // Both calculate the same number from the keys that they have of each other.
    const digits = (await node.contact('in_browser'))?.safetyNumber.replaceAll(/\D/g, '') ?? 'none';
    await page.getByRole('button', { name: /safety number/i }).click();
    await expect
      .poll(async () => (await page.getByRole('dialog').innerText()).replaceAll(/\D/g, ''))
      .toContain(digits);
  } finally {
    await node.close();
  }
});
