/**
 * The kept page: what opens without a server, and how new versions arrive. The server here is
 * really stopped, and its page is really replaced by another build.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, type Page, expect, test } from '@playwright/test';
import {
  PASSPHRASE,
  check,
  isChrome,
  message,
  openChat,
  send,
  setPassphrase,
  signUp,
} from './helpers.ts';

// One after the other, because they share a port.
test.describe.configure({ mode: 'default', timeout: 90_000 });

const PORT = 3103;
const BASE = `http://localhost:${String(PORT)}`;
const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const CACHE = 'e2ee-chat:page';
test.use({ baseURL: BASE });

let server: ChildProcess | undefined;
let folder = '';

async function start(env: Record<string, string> = {}): Promise<void> {
  server = spawn(process.execPath, [fileURLToPath(new URL('server.ts', import.meta.url))], {
    env: {
      ...process.env,
      SERVER_PORT: String(PORT),
      DATABASE_PATH: join(folder, 'chat.db'),
      KEEP_DATA: 'yes',
      ...env,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await expect
    .poll(
      () =>
        fetch(`${BASE}/health`).then(
          ({ status }) => status,
          () => 0,
        ),
      { timeout: 20_000 },
    )
    .toBe(200);
}

async function stop(): Promise<void> {
  if (server?.exitCode !== null || server.signalCode !== null) return;
  const gone = once(server, 'exit');
  server.kill();
  await gone;
}

test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'e2ee-chat-offline-'));
  await start();
});
test.afterEach(async ({ browser }) => {
  // An open page would log errors about the stopped server, also during the next test.
  await Promise.all(browser.contexts().map((context) => context.close()));
  await stop();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

/** Something else at the server's address: a proxy without a server, or one that never answers. */
async function standIn(status: number | undefined, task: () => Promise<void>): Promise<void> {
  const other = createServer((_request, response) => {
    if (status) response.writeHead(status).end('Bad gateway');
  });
  const sockets = new Set<Socket>();
  other.on('connection', (socket) => sockets.add(socket));
  other.listen(PORT, 'localhost');
  await once(other, 'listening');
  try {
    await task();
  } finally {
    for (const socket of sockets) socket.destroy();
    other.close();
    await once(other, 'close');
  }
}

/** Another build of the page. Its main script has another name, as after every change. */
function newVersion({ isComplete = true } = {}): string {
  const root = join(folder, 'new-version');
  cpSync(DIST, root, { recursive: true });
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const script = /assets\/index-[\w-]+\.js/.exec(html)?.[0] ?? '';
  const changed = html
    .replace(script, 'assets/index-new.js')
    .replace('<html lang="en">', '<html lang="en" data-build="new">');
  expect(changed).toContain('data-build');
  writeFileSync(join(root, 'index.html'), changed);
  if (isComplete) cpSync(join(root, script), join(root, 'assets/index-new.js'));
  rmSync(join(root, script));
  rmSync(join(root, `${script}.br`));
  return root;
}

const newPage = (page: Page) => page.locator('html[data-build]');
const oldPage = (page: Page) => page.locator('html:not([data-build])');

const kept = (page: Page) =>
  page.evaluate(async (name) => {
    if (!(await caches.has(name))) return [];
    const files = await (await caches.open(name)).keys();
    return files.map(({ url }) => new URL(url).pathname).sort();
  }, CACHE);

/** Signs up and waits until the page is kept. */
async function install(browser: Browser, name: string): Promise<Page> {
  const page = await signUp(browser, name);
  await expect.poll(() => kept(page)).toContain('/');
  // Without a server, browsers log every failed request. That is what these tests are about.
  page.removeAllListeners('console');
  return page;
}

const online = (page: Page) =>
  expect(page.getByRole('status')).toHaveText('Connected', { timeout: 45_000 });
const openKept = (page: Page) => page.goto('/', { waitUntil: 'domcontentloaded' });

test('keeps only public files, and only where someone has an account', async ({ browser }) => {
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto('/');
  await expect(visitor.getByLabel('Choose a username')).toBeVisible();
  expect(
    await visitor.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length),
  ).toBe(0);

  const ada = await install(browser, 'of_ada');
  await signUp(browser, 'of_bea');
  await openChat(ada, 'of_bea');
  await send(ada, 'A secret plan');
  await ada.getByLabel('Files to send').setInputFiles({
    name: 'plan.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('A secret file'),
  });
  await ada.getByRole('button', { name: 'Send 1 file' }).click();
  await expect(message(ada, 'plan.txt')).toContainText(/Delivered|Read/);
  await ada.reload();
  await online(ada);

  const assets = readdirSync(join(DIST, 'assets')).filter((name) => !name.endsWith('.br'));
  const icons = ['apple-touch-icon.png', 'favicon.svg', 'icon-192.png', 'icon-512.png'];
  const names = [
    '',
    ...assets.map((name) => `assets/${name}`),
    ...icons,
    'icon-maskable.png',
    'lab.html',
    'manifest.webmanifest',
  ];
  expect(await kept(ada)).toEqual(names.map((name) => `/${name}`).sort());
  const rules = await ada.evaluate(async (name) => {
    const cache = await caches.open(name);
    const texts = await Promise.all(
      (await cache.keys()).map(async (file) => (await cache.match(file))?.text()),
    );
    const isPrivate = /A secret|plan\.txt|of_ada|of_bea/;
    const page = await cache.match('/');
    return {
      hasSecrets: texts.some((text) => isPrivate.test(text ?? '')),
      caches: await caches.keys(),
      kept: page?.headers.get('content-security-policy'),
      server: (await fetch('/')).headers.get('content-security-policy'),
    };
  }, CACHE);
  expect(rules.hasSecrets).toBe(false);
  expect(rules.caches).toEqual([CACHE]);
  expect(rules.kept).toBe(rules.server);

  // Nothing stays when the account goes.
  await ada.getByRole('link', { name: 'Settings', exact: true }).click();
  await ada.getByRole('button', { name: 'Delete account' }).click();
  await ada.getByRole('button', { name: 'Delete keys and messages' }).click();
  await expect(ada.getByLabel('Choose a username')).toBeVisible();
  await expect.poll(() => kept(ada)).toEqual([]);
  expect(
    await ada.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length),
  ).toBe(0);
});

test('opens without a server, and what was written there arrives once', async ({ browser }) => {
  const [cid, dot] = [await install(browser, 'of_cid'), await install(browser, 'of_dot')];
  await openChat(cid, 'of_dot');
  await send(cid, 'Before');
  await expect(dot.getByRole('link', { name: /Before/ })).toBeVisible();

  await stop();
  await openKept(cid);
  const chat = cid
    .getByRole('navigation', { name: 'Conversations' })
    .getByRole('link', { name: /of_dot/ });
  await chat.click();
  await expect(message(cid, 'Before')).toBeVisible();
  await expect(cid.locator('.connection')).toHaveText(/Offline|Connecting/);
  await send(cid, 'Written offline');
  await cid.getByLabel('Files to send').setInputFiles({
    name: 'offline.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('A file from the train'),
  });
  await cid.getByRole('button', { name: 'Send 1 file' }).click();
  await expect(message(cid, 'offline.txt')).toContainText('Waiting for a connection');
  await cid.getByLabel('Message to of_dot').fill('Not finished');
  await cid.waitForTimeout(1000);

  // Again, so that it comes from the disk.
  await openKept(cid);
  await chat.click();
  await expect(message(cid, 'Written offline')).toContainText('Waiting for a connection');
  await expect(message(cid, 'offline.txt')).toContainText('Waiting for a connection');
  await expect(cid.getByLabel('Message to of_dot')).toHaveValue('Not finished');
  await check(cid, 'chat without a server');

  // The Security Lab too, which has no user data.
  await cid.goto('/lab.html', { waitUntil: 'domcontentloaded' });
  await expect(cid.getByRole('heading', { level: 1 })).toBeVisible();
  await openKept(cid);

  await start();
  await Promise.all([online(cid), online(dot)]);
  await dot.getByRole('link', { name: /of_cid/ }).click();
  for (const text of ['Before', 'Written offline', 'offline.txt']) {
    await expect(message(dot, text)).toHaveCount(1);
  }
  await dot.waitForTimeout(1500); // Long enough for a copy to arrive.
  await expect(dot.getByRole('article')).toHaveCount(3);
});

test('stays locked without a server', async ({ browser }) => {
  const eva = await install(browser, 'of_eva');
  await eva.getByRole('link', { name: 'Security', exact: true }).click();
  await eva.getByRole('button', { name: 'Set a passphrase' }).click();
  await setPassphrase(eva);
  await stop();
  await openKept(eva);
  await expect(eva.getByLabel('Passphrase')).toBeVisible();
  await expect(eva.getByRole('navigation', { name: 'Conversations' })).toHaveCount(0);
  await eva.getByLabel('Passphrase').fill('wrong');
  await eva.getByRole('button', { name: 'Unlock' }).click();
  await expect(eva.getByRole('alert')).not.toBeEmpty();
  await eva.getByLabel('Passphrase').fill(PASSPHRASE);
  await eva.getByRole('button', { name: 'Unlock' }).click();
  await expect(eva.getByRole('navigation', { name: 'Conversations' })).toBeVisible();
});

test('opens when the server hangs or a proxy has lost it', async ({ browser }) => {
  const fay = await install(browser, 'of_fay');
  await stop();
  for (const status of [502, undefined]) {
    await standIn(status, async () => {
      await openKept(fay);
      await expect(fay.getByLabel('Find someone by username')).toBeVisible();
    });
  }
});

test('says that a new version is there, and changes only when asked', async ({ browser }) => {
  const gus = await install(browser, 'of_gus');
  await install(browser, 'of_hal');
  await openChat(gus, 'of_hal');
  await stop();
  await send(gus, 'From the old version');
  await start({ WEB_ROOT: newVersion() });
  await online(gus);
  const notice = gus.locator('.is-offer');
  await expect(notice).toBeVisible();
  await check(gus, 'new version');
  await expect(oldPage(gus)).toBeAttached();

  // It can wait, and nothing that is not sent gets lost.
  await gus.getByRole('button', { name: 'Later' }).click();
  await expect(notice).toBeHidden();
  await gus.getByLabel('Message to of_hal').fill('Half a sentence');
  await stop();
  await start({ WEB_ROOT: join(folder, 'new-version') });
  await expect(notice).toBeVisible({ timeout: 45_000 });
  await gus.getByRole('button', { name: 'Reload' }).click();
  await expect(newPage(gus)).toBeAttached();
  await expect(gus.getByLabel('Message to of_hal')).toHaveValue('Half a sentence');
  await expect(message(gus, 'From the old version')).toHaveCount(1);
  await online(gus);
  await expect(notice).toBeHidden();

  // Only the new files are kept, and they work alone.
  await expect
    .poll(async () => (await kept(gus)).filter((f) => f.includes('/index-') && f.endsWith('.js')))
    .toEqual(['/assets/index-new.js']);
  await stop();
  await openKept(gus);
  await expect(newPage(gus)).toBeAttached();
  await gus.getByRole('link', { name: /of_hal/ }).click();
  await expect(message(gus, 'From the old version')).toBeVisible();
});

test('a page that is too old does not come back from the cache', async ({ browser }) => {
  const ivy = await install(browser, 'of_ivy');
  await stop();
  // So slow that the kept page would be shown, if it were still there.
  await start({ OLDEST_APP: '999', WEB_ROOT: newVersion(), PAGE_DELAY_MS: '4500' });
  await expect(ivy.getByText('There is a new version of the app')).toBeVisible({ timeout: 45_000 });
  await ivy.getByRole('button', { name: 'Reload' }).click();
  await expect(newPage(ivy)).toBeAttached({ timeout: 20_000 });
});

test('an update that arrives only in part changes nothing', async ({ browser }) => {
  const jan = await install(browser, 'of_jan');
  const before = await kept(jan);
  await stop();
  await start({ WEB_ROOT: newVersion({ isComplete: false }) });
  // Without a worker, this would be an empty page as well.
  await openKept(jan);
  await expect(newPage(jan)).toBeAttached();
  await jan.waitForTimeout(1500);
  expect(await kept(jan)).toEqual(before);
  await stop();
  await openKept(jan);
  await expect(oldPage(jan)).toBeAttached();
  await expect(jan.getByLabel('Find someone by username')).toBeVisible();
});

test('an update that does not fit changes nothing', async ({ browser }) => {
  test.skip(!isChrome, 'Only Chrome lets a test set the limit');
  const kim = await install(browser, 'of_kim');
  const before = await kept(kim);
  const devtools = await kim.context().newCDPSession(kim);
  await devtools.send('Storage.overrideQuotaForOrigin', { origin: BASE, quotaSize: 1000 });
  await stop();
  await start({ WEB_ROOT: newVersion() });
  await openKept(kim);
  await expect(newPage(kim)).toBeAttached();
  await kim.waitForTimeout(1500);
  await stop();
  await openKept(kim);
  await expect(oldPage(kim)).toBeAttached();
  expect(await kept(kim)).toEqual(expect.arrayContaining(before));
  expect(await kept(kim)).not.toContain('/assets/index-new.js');
});

test('can be taken back', async ({ browser }) => {
  const lea = await install(browser, 'of_lea');
  await stop();
  await start({ OFFLINE_PAGES: 'off' });
  await lea.reload();
  await online(lea);
  await expect.poll(() => kept(lea)).toEqual([]);
  // The account is untouched.
  await lea.reload();
  await online(lea);
  expect(await kept(lea)).toEqual([]);
});

test('is there after the browser was closed', async ({ playwright, browser }) => {
  const mia = await signUp(browser, 'of_mia');
  const profile = join(folder, 'profile');
  const type = playwright[browser.browserType().name() as 'chromium' | 'firefox' | 'webkit'];
  const options = { baseURL: BASE, ...(isChrome ? { channel: 'chrome' } : {}) };
  let context = await type.launchPersistentContext(profile, options);
  let noa = await context.newPage();
  await noa.goto('/');
  await noa.getByLabel('Choose a username').fill('of_noa');
  await noa.getByRole('button', { name: 'Create account' }).click();
  await online(noa);
  // It opens by itself, and before that openChat would close it.
  await expect(noa.getByLabel('Find someone by username')).toBeVisible();
  await openChat(noa, 'of_mia');
  await expect.poll(() => kept(noa)).toContain('/');
  mia.removeAllListeners('console');
  await stop();
  await send(noa, 'Sent after a restart');
  await expect(message(noa, 'Sent after a restart')).toContainText('Waiting for a connection');
  await context.close();

  context = await type.launchPersistentContext(profile, options);
  noa = await context.newPage();
  await openKept(noa);
  await noa.getByRole('link', { name: /of_mia/ }).click();
  await expect(message(noa, 'Sent after a restart')).toContainText('Waiting for a connection');
  await start();
  await online(noa);
  await mia.getByRole('link', { name: /of_noa/ }).click({ timeout: 45_000 });
  await expect(message(mia, 'Sent after a restart')).toHaveCount(1);
  await context.close();
});

test('can be installed, and helps with it', async ({ browser }) => {
  const oda = await install(browser, 'of_oda');
  if (isChrome) {
    const devtools = await oda.context().newCDPSession(oda);
    const { errors } = await devtools.send('Page.getAppManifest');
    expect(errors).toEqual([]);
    const { installabilityErrors } = await devtools.send('Page.getInstallabilityErrors');
    // Playwright's windows count as private ones, where nothing can be installed.
    expect(installabilityErrors.filter(({ errorId }) => errorId !== 'in-incognito')).toEqual([]);
  }
  const manifest = JSON.parse(readFileSync(join(DIST, 'manifest.webmanifest'), 'utf8')) as {
    icons: { src: string; sizes: string }[];
  };
  for (const { src, sizes } of manifest.icons) {
    const size = await oda.evaluate(async (address) => {
      const image = new Image();
      image.src = address;
      await image.decode();
      return `${String(image.naturalWidth)}x${String(image.naturalHeight)}`;
    }, src);
    expect(size, src).toBe(sizes);
  }

  await oda.getByRole('link', { name: 'Settings', exact: true }).click();
  await oda.getByRole('link', { name: 'Preferences', exact: true }).click();
  await expect(oda.getByRole('heading', { name: 'Install AEGIS' })).toBeVisible();
  await check(oda, 'installing');
  // Browsers offer this only outside of private windows, so the test does it.
  await oda.evaluate(() => {
    const offer = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: () => {
        document.title = 'Asked';
        return Promise.resolve();
      },
    });
    dispatchEvent(offer);
  });
  await oda.getByRole('button', { name: 'Install AEGIS' }).click();
  await expect(oda).toHaveTitle('Asked');
  await expect(oda.getByRole('button', { name: 'Install AEGIS' })).toBeHidden();
});

test('an iPhone hears that an installed app starts empty', async ({ browser }) => {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: false });
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
  });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByText('add AEGIS to the Home Screen first')).toBeVisible();
  await check(page, 'sign up on an iPhone');
  await page.getByLabel('Choose a username').fill('of_pia');
  await page.getByRole('button', { name: 'Create account' }).click();
  await online(page);
  await page.goto('/#settings-preferences');
  await expect(page.getByText('would start empty')).toBeVisible();
});
