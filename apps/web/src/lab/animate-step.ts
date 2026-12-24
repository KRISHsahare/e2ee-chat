import type { Place, Step } from './walkthrough.ts';

/** Longer than in the app, because these animations explain something, and people start them. */
const TRAVEL_MS = 700;
/** At the server, which holds every message in its hands. */
const STOP_MS = 250;
const FADE_MS = 180;
/** Between two changes that follow from each other. */
const GAP_MS = 120;
/** Time to read, for people who do not know the subject. */
const WORD_MS = 300;
const MIN_READING_MS = 4000;

const PLACES: Place[] = ['left', 'middle', 'right'];

/**
 * Plays a step whose finished picture is on the screen already: what the sender does, then the
 * message on its way, then what changes where it arrives, then the result. It only shows and moves
 * what is there, and knows nothing about keys. When it ends or is cancelled, nothing of it stays.
 *
 * With "isPlaying", the last animation changes nothing. It is the time to read, so that pausing
 * everything pauses that too.
 */
export function animateStep(
  player: HTMLElement,
  { move, isSenderLast }: Step,
  isPlaying: boolean,
): Animation[] {
  const animations: Animation[] = [];
  let end = 0;

  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const style = getComputedStyle(player);
    const animate = (
      target: Element | null | undefined,
      keyframes: Keyframe[],
      delay: number,
      duration = FADE_MS,
      pseudoElement?: string,
    ) => {
      const timing = { delay, duration, fill: 'backwards' as const };
      const animation = target?.animate(keyframes, {
        ...timing,
        ...(pseudoElement !== undefined && { pseudoElement }),
      });
      if (animation) animations.push(animation);
      end = Math.max(end, delay + duration);
    };
    const easeOut = style.getPropertyValue('--ease-out');
    const appear = [{ opacity: 0, easing: easeOut }, { opacity: 1 }];

    /** The changes on these cards, one after the other. Gives the time when they are done. */
    const showChanges = (places: Place[], start: number): number => {
      let done = start;
      for (const place of places) {
        const rows = player.querySelectorAll(`.person.is-${place} [data-changed]`);
        rows.forEach((row, index) => {
          const delay = start + index * GAP_MS;
          done = Math.max(done, delay + FADE_MS);
          const value = row.querySelector('dd');
          if (value?.dataset['was'] === undefined) {
            animate(row, appear, delay);
            return;
          }
          // The row was there before, so only its value changes.
          animate(row, [{ borderColor: 'var(--line)', easing: easeOut }, {}], delay);
          animate(row.querySelector('.state'), appear, delay);
          animate(value.firstElementChild, appear, delay);
          animate(
            value,
            [{ opacity: 1, easing: easeOut }, { opacity: 0 }],
            delay,
            FADE_MS,
            '::after',
          );
        });
      }
      return done;
    };

    const packet = player.querySelector('.packet');
    if (!move || !packet) {
      showChanges(PLACES, 0);
    } else {
      const middleOf = (element: Element | null) => {
        const { left, width } = element?.getBoundingClientRect() ?? { left: 0, width: 0 };
        return left + width / 2;
      };
      const card = (place: Place) => middleOf(player.querySelector(`.person.is-${place}`));
      const isStacked = card('left') === card('right');
      const travel = isStacked ? FADE_MS + GAP_MS : TRAVEL_MS;
      const stops = move.from !== 'middle' && move.to !== 'middle' && !move.isDirect;

      const start = isSenderLast ? 0 : showChanges([move.from], 0);
      const arrival = start + (stops ? travel + STOP_MS + travel : travel);
      animate(packet, appear, isStacked ? start : 0);
      if (!isStacked) {
        const at = (place: Place) => `translateX(${String(card(place) - middleOf(packet))}px)`;
        const easing = style.getPropertyValue('--ease-in-out');
        const duration = arrival - start;
        const stop = { transform: at('middle'), easing };
        animate(
          packet,
          [
            { transform: at(move.from), easing },
            ...(stops
              ? [
                  { ...stop, offset: travel / duration },
                  { ...stop, offset: 1 - travel / duration },
                ]
              : []),
            { transform: at(move.to) },
          ],
          start,
          duration,
        );
      }
      if (stops) showChanges(['middle'], start + travel);
      const receivers = PLACES.filter(
        (place) => place !== move.from && !(stops && place === 'middle'),
      );
      const received = showChanges(receivers, arrival);
      if (isSenderLast) showChanges([move.from], received);
    }
    const outcome = player.querySelector('.outcome');
    if (outcome) animate(outcome, appear, end + GAP_MS);
  }

  if (isPlaying) {
    const wordsIn = (selector: string) =>
      player.querySelector(selector)?.textContent.split(/\s+/).length ?? 0;
    const duration =
      Math.max(MIN_READING_MS, end, wordsIn('.caption') * WORD_MS) + wordsIn('.outcome') * WORD_MS;
    animations.push(player.animate(null, { duration }));
  }
  return animations;
}
