import { type Move, type Place, type Step, movesOf } from './walkthrough.ts';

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

/** The one below only watches: every message passes there, as it does in the middle. */
const PLACES: (Place | 'below')[] = ['left', 'middle', 'right', 'below'];
/** The turn of a sender whose card shows an answer to the message. */
const ANSWER = Infinity;

/**
 * Plays a step whose finished picture is on the screen already: what the sender does, then the
 * message on its way, then what changes where it arrives, then the next message, and in the end the
 * result. It only shows and moves
 * what is there, and knows nothing about keys. When it ends or is cancelled, nothing of it stays.
 *
 * With "isPlaying", the last animation changes nothing. It is the time to read, so that pausing
 * everything pauses that too.
 */
export function animateStep(player: HTMLElement, step: Step, isPlaying: boolean): Animation[] {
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

    const moves = movesOf(step);
    const passes = ({ from, to, isDirect }: Move) =>
      from !== 'middle' && to !== 'middle' && !isDirect;
    /** After how many messages this appears. Half of one is while it stops at the server. */
    const turnOf = (row: HTMLElement, place: Place | 'below'): number => {
      if (row.dataset['after'] !== undefined) return Number(row.dataset['after']);
      const sends = moves.findIndex(({ from }) => from === place);
      if (sends >= 0) return step.isSenderLast ? ANSWER : sends;
      const passing = moves.findLastIndex(passes);
      return (place === 'middle' || place === 'below') && passing >= 0
        ? passing + 0.5
        : moves.length;
    };

    /** The changes of this turn, one after the other on each card. Gives the time when they are done. */
    const showChanges = (turn: number, start: number): number => {
      let done = start;
      for (const place of PLACES) {
        const rows = [
          ...player.querySelectorAll<HTMLElement>(`.person.is-${place} [data-changed]`),
        ].filter((row) => turnOf(row, place) === turn);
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

    const middleOf = (element: Element | null) => {
      const { left, width } = element?.getBoundingClientRect() ?? { left: 0, width: 0 };
      return left + width / 2;
    };
    const card = (place: Place) => middleOf(player.querySelector(`.person.is-${place}`));
    const isStacked = card('left') === card('right');
    const travel = isStacked ? FADE_MS + GAP_MS : TRAVEL_MS;
    const packets = player.querySelectorAll('.packet');

    let time = showChanges(0, 0);
    moves.forEach((move, index) => {
      const packet = packets[index] ?? null;
      const arrival = time + (passes(move) ? travel + STOP_MS + travel : travel);
      // The first one waits at the sender from the start.
      animate(packet, appear, isStacked || index > 0 ? time : 0);
      if (!isStacked) {
        const at = (place: Place) => `translateX(${String(card(place) - middleOf(packet))}px)`;
        const easing = style.getPropertyValue('--ease-in-out');
        const duration = arrival - time;
        const stop = { transform: at('middle'), easing };
        animate(
          packet,
          [
            { transform: at(move.from), easing },
            ...(passes(move)
              ? [
                  { ...stop, offset: travel / duration },
                  { ...stop, offset: 1 - travel / duration },
                ]
              : []),
            { transform: at(move.to) },
          ],
          time,
          duration,
        );
      }
      showChanges(index + 0.5, time + travel);
      time = showChanges(index + 1, arrival);
    });
    showChanges(ANSWER, time);

    // The result, then that it was the last step.
    const finish = end;
    player
      .querySelectorAll('.log-checks, .outcome, .finished, .summary-result')
      .forEach((part, index) => {
        animate(part, appear, finish + (index + 1) * GAP_MS);
      });
  }

  if (isPlaying) {
    const wordsIn = (selector: string) =>
      [...player.querySelectorAll(selector)].reduce(
        (sum, { textContent }) => sum + textContent.trim().split(/\s+/).length,
        0,
      );
    // The caption is read while things move, and what they changed after that.
    const duration =
      Math.max(MIN_READING_MS, end, wordsIn('.caption') * WORD_MS) +
      wordsIn('[data-changed], .log-checks, .outcome') * WORD_MS;
    // How much of it is over. Not a movement to follow, but it does move.
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const bar = player.querySelector('.reading');
      const run = bar?.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], {
        duration,
      });
      if (run) animations.push(run);
    }
    animations.push(player.animate(null, { duration }));
  }
  return animations;
}
