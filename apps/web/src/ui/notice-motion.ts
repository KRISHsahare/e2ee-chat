import { type RefObject, useLayoutEffect, useRef } from 'react';

/** Faster than the entrance, which is in layout.css. */
const TIMING = { duration: 200, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };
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
