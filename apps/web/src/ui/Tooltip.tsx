import { useEffect, useRef } from 'react';

/** Controls that are only an icon. Their name is in the text for screen readers. */
const CONTROLS = '.icon-button, .send, .is-narrow .conversation';
const DELAY = 500;
/** Whoever has just read a name does not wait for the next one. */
const STILL_READING = 300;
const DISTANCE = 4;

/** Shows the names of icons to the mouse and the keyboard. One for the whole app. */
export function Tooltip() {
  const tip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const listening = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let control: Element | null = null;
    let leftAt = -Infinity;

    const hide = () => {
      clearTimeout(timer);
      control = null;
      leftAt = -Infinity;
      tip.current?.hidePopover();
    };
    const show = () => {
      const name = control?.querySelector(
        ':scope > .visually-hidden, :scope > .conversation-name',
      )?.textContent;
      if (!tip.current || !control?.isConnected || !name) return;
      tip.current.textContent = name;
      tip.current.showPopover();
      const place = control.getBoundingClientRect();
      const { width, height } = tip.current.getBoundingClientRect();
      const left = place.left + (place.width - width) / 2;
      const isBelow = place.bottom + 2 * DISTANCE + height <= innerHeight;
      tip.current.style.left = `${String(Math.max(DISTANCE, Math.min(left, innerWidth - width - DISTANCE)))}px`;
      tip.current.style.top = `${String(isBelow ? place.bottom + DISTANCE : place.top - DISTANCE - height)}px`;
    };
    const wait = (target: EventTarget | null) => {
      const next = target instanceof Element ? target.closest(CONTROLS) : null;
      if (next === control) return;
      const now = performance.now();
      const isOpen = tip.current?.matches(':popover-open') ?? false;
      const isReading = isOpen || now - leftAt < STILL_READING;
      hide();
      if (isOpen) leftAt = now;
      control = next;
      if (next && isReading) show();
      else if (next) timer = setTimeout(show, DELAY);
    };

    const { signal } = listening;
    const options = { signal, capture: true };
    document.addEventListener(
      'pointerover',
      ({ target, pointerType }) => {
        if (pointerType === 'mouse') wait(target);
      },
      options,
    );
    document.addEventListener(
      'focusin',
      ({ target }) => {
        if (target instanceof Element && target.matches(':focus-visible')) wait(target);
      },
      options,
    );
    for (const event of ['pointerdown', 'click', 'keydown', 'focusout', 'scroll', 'close'])
      document.addEventListener(event, hide, options);
    return () => {
      clearTimeout(timer);
      listening.abort();
    };
  }, []);

  // Screen readers know the name already.
  return <div ref={tip} className="tooltip" popover="manual" aria-hidden />;
}
