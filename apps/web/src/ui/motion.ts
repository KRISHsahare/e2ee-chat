import { type RefObject, useLayoutEffect, useRef } from 'react';

const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
/** For notices. Faster than their entrance, which is in layout.css. */
const TIMING = { duration: 200, easing: EASE_OUT };
const isReduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The ref of a notice. React removes it at once, so a copy that nobody can press or hear leaves
 * through the edge the notice came from, starting from where it is now.
 */
export function leaveOnRemoval(item: HTMLLIElement): () => void {
  return () => {
    const list = item.parentElement;
    const { transform, opacity, translate } = getComputedStyle(item);
    const { offsetTop } = item;
    queueMicrotask(() => {
      // Still there: development mode only tests this. Without a list, the app was locked, and
      // nothing may stay on the screen.
      if (item.isConnected || !list?.isConnected) return;
      const copy = item.cloneNode(true) as HTMLLIElement;
      copy.inert = true;
      Object.assign(copy.style, {
        position: 'absolute',
        insetInline: '0',
        insetBlockStart: `${String(offsetTop)}px`,
        translate,
        transition: 'none',
      });
      list.append(copy);
      const end = isReduced() ? transform : 'translateX(calc(100% + var(--space-4)))';
      copy.animate(
        [
          { transform, opacity },
          { transform: end, opacity: 0 },
        ],
        { ...TIMING, fill: 'forwards' },
      ).onfinish = () => {
        copy.remove();
      };
    });
  };
}

/** Lets the notices that stay slide to their new place. */
export function useClosingGaps(list: RefObject<HTMLUListElement | null>): void {
  const tops = useRef(new Map<Element, number>());
  useLayoutEffect(() => {
    const now = new Map<Element, number>();
    for (const item of list.current?.querySelectorAll<HTMLElement>(':scope > :not([inert])') ??
      []) {
      if (!item.offsetParent) continue; // Hidden, as beside the list of chats on phones.
      now.set(item, item.offsetTop);
      const distance = (tops.current.get(item) ?? item.offsetTop) - item.offsetTop;
      if (distance === 0 || isReduced()) continue;
      // Added to a movement that is still running, so a second one does not make it jump.
      item.animate([{ translate: `0 ${String(distance)}px` }, { translate: '0 0' }], {
        ...TIMING,
        composite: 'add',
      });
    }
    tops.current = now;
  });
}

/**
 * Fades in the newest message, but only the first one of a group from someone else that arrives
 * while the chat is open and its end is visible. Everything else is there at once.
 */
export function useArrival(
  newest: { seq: number; isFirstFromThem: boolean } | undefined,
  isLoaded: boolean,
  scroller: RefObject<HTMLElement | null>,
): void {
  const last = useRef<number>(undefined);
  const seq = newest?.seq ?? 0;
  const mayFade = newest?.isFirstFromThem ?? false;
  useLayoutEffect(() => {
    if (!isLoaded) return;
    const before = last.current;
    last.current = seq;
    // Older than before if the newest one was deleted.
    if (before === undefined || seq <= before || !mayFade) return;
    // The scroll area is reversed, so its end is 0.
    if (!scroller.current || scroller.current.scrollTop < -1) return;
    document.getElementById(`message-${String(seq)}`)?.parentElement?.animate(
      {
        opacity: [0, 1],
        transform: [isReduced() ? 'none' : 'translateY(0.375rem)', 'none'],
      },
      { duration: 180, easing: EASE_OUT },
    );
  }, [isLoaded, seq, mayFade, scroller]);
}
