/** The Security Lab as GitHub Pages hosts it: under /e2ee-chat/, and without our security headers. */
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import { contentSecurityPolicy } from '../../server/src/security-headers.ts';

const WEB = fileURLToPath(new URL('..', import.meta.url));
const FOLDER = fileURLToPath(new URL('../../../dist/lab', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
};

// One worker for this file, because all tests use the same folder.
test.describe.configure({ mode: 'default' });

let server: Server | undefined;
let origin: string;
/** Everything that must not happen: script errors, missing files, requests to other places. */
let problems: string[];

test.beforeAll(async () => {
  test.setTimeout(90_000);
  // Playwright sets NODE_ENV to "test", which would build another React.
  execSync('npm run build:lab', { cwd: WEB, env: { ...process.env, NODE_ENV: 'production' } });
  const files = new Map(
    readdirSync(FOLDER, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [path.slice(FOLDER.length).replaceAll('\\', '/'), readFileSync(path)]),
  );
  const pages = createServer((request, response) => {
    const path = (request.url ?? '').replace(/^\/e2ee-chat(?=\/)/, '');
    const name = path === '/' ? '/index.html' : path;
    const file = path === request.url ? undefined : files.get(name);
    if (!file) return response.writeHead(404).end();
    return response.writeHead(200, { 'Content-Type': TYPES[extname(name)] ?? '' }).end(file);
  });
  server = pages;
  await new Promise<void>((resolve) => pages.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${String((pages.address() as AddressInfo).port)}`;
});

test.afterAll(() => {
  server?.closeAllConnections();
  server?.close();
});

test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('response', (answer) => {
    if (!answer.ok()) problems.push(`${String(answer.status())} ${answer.url()}`);
  });
  page.on('request', (request) => {
    if (!request.url().startsWith(`${origin}/e2ee-chat/`)) problems.push(request.url());
  });
});

const experiment = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

test('the online lab runs under its own address', async ({ page }) => {
  await page.goto(`${origin}/e2ee-chat/`);
  const replay = experiment(page, 'Replay');
  await replay.getByRole('button', { name: 'Deliver the message' }).click();
  await replay.getByRole('button', { name: 'Deliver the same message again' }).click();
  await expect(replay.getByRole('status')).toContainText('Rejected on attempt 2');
  await experiment(page, 'Man in the middle').getByLabel('swaps in its own keys').check();
  await expect(page.getByText('The numbers differ')).toBeVisible();

  await expect(page.getByText('has not been audited')).toBeVisible();
  await expect(page.getByRole('link', { name: 'AEGIS on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/KRISHsahare/e2ee-chat',
  );
  await expect(page.getByRole('link', { name: 'Open AEGIS' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a link to one attack opens that attack', async ({ page }) => {
  await page.goto(`${origin}/e2ee-chat/#attacks/replay`);
  await expect(page.getByRole('article', { name: 'Replay', exact: true })).toBeVisible();
  expect(problems).toEqual([]);
});

test('the online lab keeps the security policy', async ({ page }) => {
  await page.goto(`${origin}/e2ee-chat/`);
  await expect(page.getByRole('heading', { name: 'Security Lab' })).toBeVisible();
  expect(problems).toEqual([]);

  const policy = page.locator('meta[http-equiv="Content-Security-Policy"]');
  await expect(policy).toHaveAttribute(
    'content',
    contentSecurityPolicy().replace(" frame-ancestors 'none';", ''),
  );
  const injected = await page.evaluate(() => {
    const script = document.createElement('script');
    script.append('window.injected = true');
    document.head.append(script);
    return 'injected' in window;
  });
  expect(injected).toBe(false);
});

test('only the lab is published', () => {
  const names = readdirSync(FOLDER);
  expect(names).toEqual(expect.arrayContaining(['index.html', 'licenses.md']));
  for (const name of ['lab.html', 'sw.js', 'sw-off.js']) {
    expect(existsSync(join(FOLDER, name)), name).toBe(false);
  }
  expect(readdirSync(join(FOLDER, 'assets')).filter((name) => name.startsWith('index-'))).toEqual(
    [],
  );
});
