import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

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

/** Fades in an emoji that someone else adds while the message is shown, but not one more of it. */
export function useNewReactions(list: RefObject<HTMLUListElement | null>): void {
  const known = useRef<Set<Element>>(undefined);
  useLayoutEffect(() => {
    const before = known.current;
    known.current = new Set(list.current?.children);
    if (!before) return;
    for (const item of known.current) {
      if (before.has(item) || item.querySelector('[aria-pressed="true"]')) continue;
      item.animate(
        { opacity: [0, 1], transform: [isReduced() ? 'none' : 'scale(0.95)', 'none'] },
        { duration: 180, easing: EASE_OUT },
      );
    }
  });
}

/**
 * Fades in the new state when the contact on the screen becomes verified. It says that this was
 * saved, so it needs the state from the store. A warning, an undo and the first load are there at
 * once.
 */
export function useVerifiedFade(
  target: RefObject<HTMLElement | null>,
  peer: string,
  isVerified: boolean | undefined,
): void {
  const last = useRef<{ peer: string; isVerified: boolean | undefined }>(undefined);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { peer, isVerified };
    if (!isVerified || before?.peer !== peer || before.isVerified !== false) return;
    for (const part of target.current?.children ?? []) {
      part.animate({ opacity: [0, 1] }, { duration: 180, easing: EASE_OUT });
    }
  }, [target, peer, isVerified]);
}

/**
 * Lets the photo of a viewer grow out of its preview in the same message, if there is one. Not if it
 * is opened with the keyboard. That can only be seen before the viewer is shown and takes the focus.
 */
export function useGrowth(viewer: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const photo = viewer.current?.querySelector('img');
    const preview = viewer.current?.parentElement?.querySelector('.picture-frame img');
    if (!photo || !preview || isReduced() || document.querySelector(':focus-visible')) return;
    let isCurrent = true;
    const grow = () => {
      if (!isCurrent) return;
      photo.style.opacity = '';
      if (photo.naturalWidth === 0) return; // It cannot be shown.
      const from = preview.getBoundingClientRect();
      const to = photo.getBoundingClientRect();
      const x = from.left + from.width / 2 - (to.left + to.width / 2);
      const y = from.top + from.height / 2 - (to.top + to.height / 2);
      const scale = Math.max(from.width / to.width, from.height / to.height);
      // The preview of a very long or wide photo shows only its middle.
      const cutX = (to.width - from.width / scale) / 2;
      const cutY = (to.height - from.height / scale) / 2;
      photo.animate(
        {
          transform: [`translate(${String(x)}px, ${String(y)}px) scale(${String(scale)})`, 'none'],
          clipPath: [`inset(${String(cutY)}px ${String(cutX)}px)`, 'inset(0)'],
        },
        { duration: 300, easing: EASE_OUT },
      );
    };
    // Its size is not known before. Otherwise it could be seen at the end first.
    photo.style.opacity = '0';
    photo.decode().then(grow, grow);
    return () => {
      isCurrent = false;
      photo.style.opacity = '';
    };
  }, [viewer]);
}
