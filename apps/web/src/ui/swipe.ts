import { type PointerEvent, useRef } from 'react';

/** Smaller movements can still become a tap or scrolling. */
const START_PX = 10;
/** From here on, letting go replies. */
const REPLY_PX = 56;
/** So does a fast flick over a shorter distance. */
const FLICK_PX = 20;
const FLICK_PX_PER_MS = 0.5;
/** Whoever holds still this long before letting go did not flick. */
const PAUSE_MS = 80;
/** Phones use swipes from the edge to go back. */
const EDGE_PX = 24;
/** Beyond the end, it moves only this part of the way. */
const RESISTANCE = 0.2;

/** It fades in with the distance, and is complete when letting go replies. */
const iconOf = (message: HTMLElement) => message.querySelector<HTMLElement>('.swipe-icon');

interface Swipe {
  pointerId: number;
  startX: number;
  isMoving: boolean;
  x: number;
  time: number;
  speed: number;
}

/**
 * Swiping a message to the right replies to it. For touch only, and the menu of the message does
 * the same. Scrolling stays with the browser through touch-action in the CSS: when it takes over,
 * it cancels the pointer.
 *
 * The styles are written directly, because rendering for each movement would be too slow.
 */
export function useSwipe(onReply: (() => void) | undefined) {
  const swipe = useRef<Swipe>(undefined);

  const end = (event: PointerEvent<HTMLElement>, isDone: boolean) => {
    const current = swipe.current;
    if (current?.pointerId !== event.pointerId) return;
    swipe.current = undefined;
    const { style } = event.currentTarget;
    const icon = iconOf(event.currentTarget);
    style.transition = '';
    style.transform = '';
    if (icon) Object.assign(icon.style, { transition: '', opacity: '' });
    if (!isDone || !current.isMoving) return;
    const distance = event.clientX - current.startX;
    const isFlick =
      distance > FLICK_PX &&
      current.speed > FLICK_PX_PER_MS &&
      event.timeStamp - current.time < PAUSE_MS;
    if (distance > REPLY_PX || isFlick) onReply?.();
  };

  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const { target, clientX, pointerId, timeStamp } = event;
      if (!onReply || event.pointerType !== 'touch' || !event.isPrimary) return;
      // The slider of a voice message moves sideways as well, and so do the ends of a selection.
      // The viewer of a photo is a dialog inside the message.
      const isOther = target instanceof Element && target.closest('input, dialog');
      if (clientX < EDGE_PX || isOther || getSelection()?.isCollapsed === false) return;
      swipe.current = {
        pointerId,
        startX: clientX,
        isMoving: false,
        x: clientX,
        time: timeStamp,
        speed: 0,
      };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const { currentTarget, clientX, pointerId, timeStamp } = event;
      const current = swipe.current;
      if (current?.pointerId !== pointerId) return;
      if (!current.isMoving) {
        if (Math.abs(clientX - current.startX) < START_PX) return;
        current.isMoving = true;
        // It starts where it is, which is not 0 if it was caught on its way back.
        const { transform } = getComputedStyle(currentTarget);
        current.startX = clientX - new DOMMatrixReadOnly(transform).m41;
        currentTarget.style.transition = 'none';
      }
      if (timeStamp > current.time) {
        current.speed = (clientX - current.x) / (timeStamp - current.time);
        current.x = clientX;
        current.time = timeStamp;
      }
      const distance = Math.max(0, clientX - current.startX);
      const shown = Math.min(distance, REPLY_PX) + Math.max(0, distance - REPLY_PX) * RESISTANCE;
      currentTarget.style.transform = `translateX(${String(shown)}px)`;
      const icon = iconOf(currentTarget);
      if (icon) {
        const opacity = String(Math.min(1, distance / REPLY_PX));
        Object.assign(icon.style, { transition: 'none', opacity });
      }
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      end(event, true);
    },
    onPointerCancel: (event: PointerEvent<HTMLElement>) => {
      end(event, false);
    },
  };
}
