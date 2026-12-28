/**
 * The emergency version of sw.ts: removes the kept page, and then itself. The server delivers it as
 * /sw.js when OFFLINE_PAGES is off. Accounts and chats are in another place and stay.
 *
 * It does not reload pages. They would register it again, and so on without end.
 */
declare const self: ServiceWorkerGlobalScope;
// Makes it a file of its own for TypeScript. The build leaves it out.
export {};

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(remove());
});

async function remove(): Promise<void> {
  await Promise.all((await caches.keys()).map((name) => caches.delete(name)));
  await self.registration.unregister();
}
