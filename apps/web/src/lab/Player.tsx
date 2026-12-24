import {
  type MouseEvent,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Outcome } from './Outcome.tsx';
import { animateStep } from './animate-step.ts';
import type { Item, Place, Step, Walkthrough } from './walkthrough.ts';

const PLACES: Place[] = ['left', 'middle', 'right'];
const STATES = { new: 'New', gone: 'Gone', bad: 'Problem', good: 'OK' };

interface View {
  index: number;
  /** "still" shows the finished step, and "play" goes on to the next one by itself. */
  motion: 'still' | 'step' | 'play';
}

const FIRST: View = { index: 0, motion: 'still' };

interface PlayerProps {
  walkthrough: Walkthrough;
  heading: RefObject<HTMLHeadingElement | null>;
}

/** Shows a simulation one step at a time, from the view of all three. */
export function Player({ walkthrough, heading }: PlayerProps) {
  const { title, scenario, people, options, explanation, limits, notice } = walkthrough;
  const id = useId();
  const [isProtected, setIsProtected] = useState(true);
  const [steps, setSteps] = useState<Step[] | 'failed' | null>(null);
  const [view, setView] = useState(FIRST);
  const [isPaused, setIsPaused] = useState(false);
  const player = useRef<HTMLElement>(null);
  const running = useRef<Animation[]>([]);

  const run = useCallback(() => {
    let isCurrent = true;
    walkthrough.steps(isProtected).then(
      (computed) => {
        if (isCurrent) setSteps(computed);
      },
      (error: unknown) => {
        console.error(error);
        if (isCurrent) setSteps('failed');
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [walkthrough, isProtected]);
  useEffect(run, [run]);

  const { index, motion } = view;
  const step = Array.isArray(steps) ? steps[index] : undefined;
  const isPlaying = motion === 'play' && !isPaused;

  // Before the browser draws, so that no effect can be seen before its cause.
  useLayoutEffect(() => {
    if (!player.current || !step || view.motion === 'still') return;
    const animations = animateStep(player.current, step, view.motion === 'play');
    running.current = animations;
    const reading = view.motion === 'play' ? animations.at(-1) : undefined;
    if (reading) {
      reading.onfinish = () => {
        const isLast = !Array.isArray(steps) || view.index + 1 === steps.length;
        setView(isLast ? { ...view, motion: 'still' } : { ...view, index: view.index + 1 });
      };
    }
    return () => {
      for (const animation of animations) animation.cancel();
      running.current = [];
    };
  }, [view, step, steps]);

  const pause = useCallback(() => {
    // Finished ones would start again later.
    for (const one of running.current) if (one.playState === 'running') one.pause();
    setIsPaused(true);
  }, []);
  const resume = () => {
    for (const one of running.current) if (one.playState === 'paused') one.play();
    setIsPaused(false);
  };
  useEffect(() => {
    if (!isPlaying) return;
    const stopIfHidden = () => {
      if (document.visibilityState === 'hidden') pause();
    };
    document.addEventListener('visibilitychange', stopIfHidden);
    return () => {
      document.removeEventListener('visibilitychange', stopIfHidden);
    };
  }, [isPlaying, pause]);

  /** Always a new object, so the same step can be played again. */
  const show = (next: View) => {
    setView({ ...next });
    setIsPaused(false);
  };
  const play = () => {
    const isAtEnd = Array.isArray(steps) && index + 1 === steps.length;
    show({ index: isAtEnd ? 0 : index, motion: 'play' });
  };
  /** Pressed with the keyboard, the step is there at once, like everywhere else in the app. */
  const motionFor = (event: MouseEvent) => (event.detail === 0 ? 'still' : 'step');

  const choose = (value: boolean) => {
    setIsProtected(value);
    setSteps(null);
    show(FIRST);
  };
  const option = (value: boolean, label: string) => (
    <label>
      <input
        type="radio"
        name={id}
        checked={isProtected === value}
        onChange={() => {
          choose(value);
        }}
      />
      {label}
    </label>
  );

  return (
    <article ref={player} className="player" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} ref={heading} tabIndex={-1}>
        {title}
      </h2>
      {notice !== undefined && <p className="planned">{notice}</p>}
      {scenario.map((text) => (
        <p key={text}>{text}</p>
      ))}
      {options && (
        <fieldset className="choices">
          <legend>Run it</legend>
          {option(true, options.protected)}
          {option(false, options.unprotected)}
        </fieldset>
      )}
      {steps === 'failed' ? (
        <p role="alert">The simulation stopped with an error. Reload the page to try again.</p>
      ) : !step || !Array.isArray(steps) ? (
        <p className="hint">Making keys for new sample users</p>
      ) : (
        <>
          {/* Above everything that changes its height, so that no button moves away. */}
          <div className="player-controls">
            <button
              type="button"
              className="button is-quiet"
              onClick={isPlaying ? pause : motion === 'play' ? resume : play}
            >
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <button
              type="button"
              className="button is-quiet"
              disabled={index === 0}
              onClick={() => {
                show({ index: index - 1, motion: 'still' });
              }}
            >
              Previous step
            </button>
            <button
              type="button"
              className="button"
              onClick={(event) => {
                show({ index: (index + 1) % steps.length, motion: motionFor(event) });
              }}
            >
              {index + 1 < steps.length ? 'Next step' : 'Start again'}
            </button>
            <ol className="progress" aria-label="Steps">
              {steps.map((one, number) => (
                <li key={number}>
                  <button
                    type="button"
                    title={one.title}
                    aria-current={number === index ? 'step' : undefined}
                    className={number <= index ? 'is-done' : undefined}
                    onClick={(event) => {
                      show({
                        index: number,
                        motion: number === index ? motionFor(event) : 'still',
                      });
                    }}
                  >
                    <span className="visually-hidden">
                      Step {number + 1}: {one.title}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
          <div className="caption" aria-live="polite">
            <p className="hint">
              Step {index + 1} of {steps.length}
              {notice !== undefined && ', only a plan'}
            </p>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
          </div>
          <Stage step={step} before={steps[index - 1]} people={people} />
          {step.outcome && (
            <Outcome
              title={step.outcome.title}
              {...(step.outcome.attack && { attack: step.outcome.attack })}
            >
              {step.outcome.text}
            </Outcome>
          )}
        </>
      )}
      <section aria-labelledby={`${id}-why`}>
        <h3 id={`${id}-why`}>Technical explanation</h3>
        <ul className="points">
          {explanation.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
        <h3>What it does not solve</h3>
        <p>{limits}</p>
      </section>
    </article>
  );
}

function Stage({
  step,
  before,
  people,
}: {
  step: Step;
  before: Step | undefined;
  people: Walkthrough['people'];
}) {
  const { move } = step;
  const names = move && ([people[move.from].name, people[move.to].name] as const);
  return (
    <div className="stage">
      {move && names && (
        <p className={`move from-${move.from} to-${move.to}`}>
          <span className="visually-hidden">
            {names[0]} to {names[1]}:{' '}
          </span>
          <span className="packet">{move.label}</span>
        </p>
      )}
      {PLACES.map((place) => (
        <section
          key={place}
          className={`person is-${place} ${move && (move.from === place || move.to === place) ? 'is-active' : ''}`}
          aria-label={`${people[place].name}’s view`}
        >
          <h4>{people[place].name}</h4>
          <p className="hint">{people[place].role}</p>
          <Items items={step[place]} before={before?.[place] ?? []} />
        </section>
      ))}
    </div>
  );
}

function Items({ items, before }: { items: Item[]; before: Item[] }) {
  if (items.length === 0) return <p className="hint">Nothing happens here</p>;
  return (
    <dl>
      {items.map(({ label, value, state }) => {
        const was = before.find((other) => other.label === label)?.value;
        return (
          // The marks for what changed are only for animate-step.ts.
          <div
            key={label}
            className={state && `is-${state}`}
            data-changed={was === value ? undefined : ''}
          >
            <dt>
              {label}
              {state && <span className="state">{STATES[state]}</span>}
            </dt>
            <dd data-was={was === value ? undefined : was}>
              <span>{value}</span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
