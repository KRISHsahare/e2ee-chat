/**
 * The page's side of worker/sw.ts, which keeps the page for times without a server. If any of this
 * fails, for example in a private window, the app works as without it.
 */

/** worker/sw.ts has the same name. */
const CACHE = 'e2ee-chat:page';
const WORKER = '/sw.js';

interface TrustedTypes {
  createPolicy(
    name: string,
    rules: { createScriptURL: (url: string) => string },
  ): { createScriptURL: (url: string) => string };
}

// The only exception that the page rules allow. Made at the start, because there can be only one.
const policy = (globalThis as { trustedTypes?: TrustedTypes }).trustedTypes?.createPolicy(
  'aegis-worker',
  {
    createScriptURL: (url) => {
      if (url !== WORKER) throw new TypeError('Not the address of the worker');
      return url;
    },
  },
);

/** For browsers with an account. Vite's development server has no worker. */
export async function keepPage(): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  try {
    const address = policy?.createScriptURL(WORKER) ?? WORKER;
    await navigator.serviceWorker.register(address, { updateViaCache: 'none' });
  } catch (error) {
    console.warn(error);
  }
}

/** When the account is gone. */
export async function removeKeptPage(): Promise<void> {
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
    await caches.delete(CACHE);
  } catch (error) {
    console.warn(error);
  }
}

/** For a page that is too old. The kept one is too, and a slow server would bring it back. */
export async function reloadPastKept(): Promise<void> {
  await caches.delete(CACHE).catch(console.warn);
  location.reload();
}

/** Whether the server has another version of this page. The name of its script tells them apart. */
export async function hasNewVersion(): Promise<boolean> {
  const script = document.querySelector<HTMLScriptElement>('script[type="module"]');
  try {
    const page = await fetch('/', { cache: 'no-store' });
    return (
      page.ok && script !== null && !(await page.text()).includes(new URL(script.src).pathname)
    );
  } catch {
    return false;
  }
}
