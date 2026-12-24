import { useEffect } from 'react';

const CHECK_MS = 10_000;
const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;

/** Locks after some minutes without any use of the page. Zero never locks. */
export function useAutoLock(minutes: number, onLock: () => void): void {
  useEffect(() => {
    if (minutes === 0) return;
    let lastUse = Date.now();
    // Timers sleep with the computer, so the time is also checked before anything counts as use.
    const isOver = () => Date.now() - lastUse > minutes * 60_000;
    const check = () => {
      if (isOver()) onLock();
    };
    let place: string | undefined;
    const use = (event: Event) => {
      if (isOver()) {
        onLock();
        return;
      }
      if (event instanceof PointerEvent && event.type === 'pointermove') {
        // Safari also sends this for a mouse that lies still, whenever the page moves below it. An
        // arriving message must not keep the app open, so only a new place counts.
        const before = place;
        place = [event.clientX, event.clientY].join();
        if (before === undefined || before === place) return;
      }
      lastUse = Date.now();
    };
    const timer = setInterval(check, CHECK_MS);
    document.addEventListener('visibilitychange', check);
    for (const name of ACTIVITY) addEventListener(name, use, { capture: true, passive: true });
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      for (const name of ACTIVITY) removeEventListener(name, use, { capture: true });
    };
  }, [minutes, onLock]);
}
