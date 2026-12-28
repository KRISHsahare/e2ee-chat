/**
 * Keeps the public files of the page, so that it opens without a server, and shows pushes. It never
 * sees a message, a key or a login: it has no code for the database, leaves alone what is not in
 * these lists, and does not read what is in a push.
 *
 * If this file has a mistake, it stays on the devices. sw-off.ts takes it back.
 * See docs/PWA_ARCHITECTURE.md.
 */
declare const self: ServiceWorkerGlobalScope;
// Makes it a file of its own for TypeScript. The build leaves it out.
export {};

/** src/offline.ts has the same name. */
const CACHE = 'e2ee-chat:page';
const PAGES = ['/', '/lab.html'];
const OTHERS = [
  '/apple-touch-icon.png',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable.png',
  '/manifest.webmanifest',
];
/** After this, the kept page is shown. */
const PATIENCE_MS = 3000;

self.addEventListener('install', (event) => {
  // The pages do not depend on it, so a new one can take over at once.
  void self.skipWaiting();
  event.waitUntil(update());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== self.location.origin) return;
  if (request.mode === 'navigate' && PAGES.includes(pathname)) {
    const answer = fetch(request);
    event.respondWith(openPage(pathname, answer));
    // Also if the answer came too late for this time.
    event.waitUntil(answer.then(({ ok }) => (ok ? update() : undefined)).catch(() => undefined));
  } else if (pathname.startsWith('/assets/') || OTHERS.includes(pathname)) {
    event.respondWith(findKept(pathname).then((kept) => kept ?? fetch(request)));
  }
});

/**
 * Always the same, because this program knows no more, and whoever sees the screen should not either.
 * The tag puts a new one in the place of the old one. "renotify" makes that heard, for calls.
 */
self.addEventListener('push', (event) => {
  const options: NotificationOptions & { renotify: boolean } = {
    body: 'There may be something new. Open AEGIS to look.',
    icon: '/icon-192.png',
    tag: 'e2ee-chat:push',
    renotify: true,
  };
  event.waitUntil(self.registration.showNotification('AEGIS', options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openApp());
});

async function openApp(): Promise<void> {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const app = windows.find(({ url }) => new URL(url).pathname === '/');
  await (app ? app.focus() : self.clients.openWindow('/'));
}

const findKept = (path: string) => caches.match(path, { cacheName: CACHE });

/** The server first, so that a reload brings the newest version. */
async function openPage(path: string, answer: Promise<Response>): Promise<Response> {
  const kept = await findKept(path);
  if (!kept) return answer;
  const patience = new Promise<undefined>((resolve) => {
    setTimeout(resolve, PATIENCE_MS);
  });
  const first = await Promise.race([answer.catch(() => undefined), patience]);
  return first && first.status < 500 ? first : kept;
}

let running = Promise.resolve();

/** One after the other, or one could delete the files that another has just added. */
function update(): Promise<void> {
  running = running.then(keepNewest, keepNewest);
  return running;
}

/** Keeps the newest version with all its files. If anything goes wrong, the one before stays. */
async function keepNewest(): Promise<void> {
  const pages = await Promise.all(PAGES.map(load));
  if ((await Promise.all(pages.map(isKept))).every(Boolean)) return;

  const texts = await Promise.all(pages.map(({ response }) => response.clone().text()));
  const assets = texts.flatMap((html) => html.match(/\/assets\/[\w.-]+/g) ?? []);
  const cache = await caches.open(CACHE);
  const before = (await cache.keys()).map(({ url }) => new URL(url).pathname);
  const missing = new Set([...OTHERS, ...assets.filter((path) => !before.includes(path))]);
  const files = await Promise.all([...missing].map(load));
  await Promise.all(files.map(({ path, response }) => cache.put(path, response)));
  // The pages come last. Until then, the kept ones still find their own files.
  await Promise.all(pages.map(({ path, response }) => cache.put(path, response)));
  const current = [...PAGES, ...OTHERS, ...assets];
  await Promise.all(
    before.filter((path) => !current.includes(path)).map((path) => cache.delete(path)),
  );
}

interface Loaded {
  path: string;
  response: Response;
}

/** Past the browser's ordinary cache, which may remember an error. */
async function load(path: string): Promise<Loaded> {
  const response = await fetch(path, { cache: 'reload' });
  if (!response.ok) throw new Error(`${path}: ${String(response.status)}`);
  return { path, response };
}

/** Also compares the rules of the page, which are kept together with it. */
async function isKept({ path, response }: Loaded): Promise<boolean> {
  const kept = await findKept(path);
  const rules = 'Content-Security-Policy';
  return (
    kept?.headers.get(rules) === response.headers.get(rules) &&
    (await kept.text()) === (await response.clone().text())
  );
}
