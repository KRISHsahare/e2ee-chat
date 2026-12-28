import { useSyncExternalStore } from 'react';

/** Only Chrome and Edge have it, and only while the app is not installed. */
interface InstallOffer extends Event {
  prompt: () => Promise<unknown>;
}

let offer: InstallOffer | undefined;
const listeners = new Set<() => void>();
const setOffer = (next?: InstallOffer) => {
  offer = next;
  for (const listener of listeners) listener();
};

/** The browser says it once, soon after the start, so this must not wait for the settings. */
export function watchInstallOffer(): void {
  addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault(); // The settings ask, not a bar over the chats.
    setOffer(event as InstallOffer);
  });
  addEventListener('appinstalled', () => {
    setOffer();
  });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Opens the browser's own question. Undefined where a page cannot do that. */
export function useInstallOffer(): (() => Promise<void>) | undefined {
  const current = useSyncExternalStore(subscribe, () => offer);
  return (
    current &&
    (async () => {
      setOffer(); // Works only once.
      await current.prompt();
    })
  );
}

export const isInstalled = () => matchMedia('(display-mode: standalone)').matches;

/** On iPhones and iPads, an installed app has its own storage. Only there is "standalone" known. */
export const startsEmpty = () =>
  'standalone' in navigator && navigator.standalone === false && navigator.maxTouchPoints > 1;
