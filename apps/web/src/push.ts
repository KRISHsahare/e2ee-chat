/**
 * Lets the server wake this browser while the app is closed, if the user asked for that. A push is
 * empty, and worker/sw.ts always shows the same. See docs/PUSH_NOTIFICATION_SECURITY.md.
 */
import type { ChatClient } from './client/chat-client.ts';
import { pushKindsOf } from './client/push-kinds.ts';

/** An address that lives long would let the push service follow a browser for longer. */
const RENEW_MS = 30 * 24 * 60 * 60_000;
const PATIENCE_MS = 30_000;

export const canPush = () =>
  'PushManager' in window && 'Notification' in window && 'serviceWorker' in navigator;

let running: Promise<unknown> = Promise.resolve();
/** One after the other, because each reads and changes the same address. */
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const next = running.then(task, task);
  running = next;
  return next;
}

/** Only for a press by the user. Returns false if the browser may not show notifications. */
export async function turnOnPushes(client: ChatClient): Promise<boolean> {
  // Not in turn, because browsers only ask right after a press.
  if ((await Notification.requestPermission()) !== 'granted') return false;
  await inTurn(() => subscribe(client, Date.now()));
  return true;
}

export const turnOffPushes = (client: ChatClient): Promise<void> => inTurn(() => end(client));

/**
 * For each new connection and each change of the settings: tells the server the address again, and
 * replaces an old one. Notices if the browser took the permission back.
 */
export async function syncPushes(client: ChatClient): Promise<void> {
  try {
    await inTurn(async () => {
      const { pushSince } = await client.settings();
      if (pushSince === 0) return;
      if (!canPush() || Notification.permission !== 'granted' || client.pushKey === null) {
        await end(client);
        return;
      }
      // The user is here, so the notification has done its work.
      const notifications = await (await worker()).getNotifications();
      for (const notification of notifications) notification.close();
      await subscribe(client, pushSince);
    });
  } catch (error) {
    console.warn(error); // Tried again with the next connection.
  }
}

async function subscribe(client: ChatClient, since: number): Promise<void> {
  const key = client.pushKey;
  if (!key) throw new Error('This server has no pushes');
  const { pushManager } = await worker();
  let current = await pushManager.getSubscription();
  let madeAt = since;
  const isOld = Math.abs(Date.now() - since) > RENEW_MS;
  if (current && (isOld || !hasKey(current, key))) {
    await current.unsubscribe();
    current = null;
  }
  if (!current) {
    current = await within(
      pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }),
      'The push service',
    );
    madeAt = Date.now();
  }
  await client.savePush(current.endpoint, pushKindsOf(await client.settings()));
  if (madeAt !== (await client.settings()).pushSince) {
    await client.changeSettings({ pushSince: madeAt });
  }
}

/** The browser first. Then the server's address is of no use, even if it does not hear of it. */
async function end(client: ChatClient): Promise<void> {
  await client.changeSettings({ pushSince: 0 });
  const registration = await navigator.serviceWorker.getRegistration();
  await (await registration?.pushManager.getSubscription())?.unsubscribe();
  await client.deletePush().catch(console.warn);
}

/** The one that shows pushes. It may still be starting, or not come at all. */
const worker = () => within(navigator.serviceWorker.ready, 'The program for notifications');

/** Browsers wait for these without end, and then nothing here would work any more. */
function within<T>(task: Promise<T>, name: string): Promise<T> {
  const timeout = new Promise<never>((_resolve, reject) => {
    setTimeout(() => {
      reject(new Error(`${name} did not answer`));
    }, PATIENCE_MS);
  });
  return Promise.race([task, timeout]);
}

function hasKey({ options }: PushSubscription, key: string): boolean {
  if (!options.applicationServerKey) return false;
  const bytes = new Uint8Array(options.applicationServerKey);
  const text = btoa(String.fromCharCode(...bytes));
  return text.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '') === key;
}
