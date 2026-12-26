import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { KeyLogView } from './KeyLogView.tsx';
import { Outcome } from './Outcome.tsx';
import { animateStep } from './animate-step.ts';
import {
  type Item,
  type Person,
  type Place,
  type Step,
  type Walkthrough,
  movesOf,
} from './walkthrough.ts';

const PLACES: Place[] = ['left', 'middle', 'right'];
/** For people who read faster or slower. It changes the time, and nothing else. */
const SPEEDS = [0.5, 1, 2];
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
  /** What to watch after this. */
  next: { title: string; link: string } | undefined;
  /** Called when the last step was shown to its end. */
  onEnd: () => void;
  speed: number;
  onSpeed: (speed: number) => void;
}

/** Shows a simulation one step at a time, from the view of all three. */
export function Player({ walkthrough, heading, next, onEnd, speed, onSpeed }: PlayerProps) {
  const { title, scenario, people, options, explanation, limits, notice, about } = walkthrough;
  const { kind = 'only a plan', attack } = walkthrough;
  const id = useId();
  const [isProtected, setIsProtected] = useState(true);
  const [steps, setSteps] = useState<Step[] | 'failed' | null>(null);
  const [view, setView] = useState(FIRST);
  const [isPaused, setIsPaused] = useState(false);
  const player = useRef<HTMLElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const caption = useRef<HTMLDivElement>(null);
  const running = useRef<Animation[]>([]);
  const rate = useRef(speed);
  const stopRun = useRef(() => {});

  /** Only the newest run counts, whatever was chosen or tried again meanwhile. */
  const run = useCallback(() => {
    stopRun.current();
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
    stopRun.current = () => {
      isCurrent = false;
    };
  }, [walkthrough, isProtected]);
  useEffect(() => {
    run();
    return () => {
      stopRun.current();
    };
  }, [run]);

  const { index, motion } = view;
  const step = Array.isArray(steps) ? steps[index] : undefined;
  const isAtEnd = Array.isArray(steps) && index + 1 === steps.length;
  const end = useRef(onEnd);
  useEffect(() => {
    end.current = onEnd;
  });
  useEffect(() => {
    if (isAtEnd && motion === 'still') end.current();
  }, [isAtEnd, motion]);
  const isPlaying = motion === 'play' && !isPaused;

  // On a phone the buttons stay on the screen, and the step may begin above it.
  useLayoutEffect(() => {
    if (!controls.current || !caption.current) return;
    const { bottom } = controls.current.getBoundingClientRect();
    const { top } = caption.current.getBoundingClientRect();
    if (top < bottom) scrollBy(0, top - bottom - 8);
  }, [index]);

  // Before the browser draws, so that no effect can be seen before its cause.
  useLayoutEffect(() => {
    if (!player.current || !step || view.motion === 'still') return;
    const animations = animateStep(player.current, step, view.motion === 'play');
    for (const one of animations) one.playbackRate = rate.current;
    running.current = animations;
    const reading = view.motion === 'play' ? animations.at(-1) : undefined;
    if (reading) {
      reading.onfinish = () => {
        const isLast = !Array.isArray(steps) || view.index + 1 === steps.length;
        setView(isLast ? { ...view, motion: 'still' } : { ...view, index: view.index + 1 });
      };
    }
    if (view.motion === 'step' && isAtEnd) {
      Promise.all(animations.map(({ finished }) => finished)).then(
        () => {
          end.current();
        },
        () => undefined, // Cancelled, because someone went on.
      );
    }
    return () => {
      for (const animation of animations) animation.cancel();
      running.current = [];
    };
  }, [view, step, steps, isAtEnd]);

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
    show({ index: isAtEnd ? 0 : index, motion: 'play' });
  };
  const changeSpeed = (value: number) => {
    rate.current = value;
    for (const one of running.current) one.updatePlaybackRate(value);
    onSpeed(value);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    // The list of speeds has its own use for these keys, and the browser for the others.
    if (target.tagName === 'SELECT' || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!Array.isArray(steps)) return;
    const last = steps.length - 1;
    const goal = {
      ArrowLeft: Math.max(0, index - 1),
      ArrowRight: Math.min(last, index + 1),
      Home: 0,
      End: last,
    }[event.key];
    if (goal === undefined) return;
    event.preventDefault();
    show({ index: goal, motion: 'still' });
    const list = target.closest('.progress');
    list?.querySelectorAll('button')[goal]?.focus();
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
        <div className="failed" role="alert">
          <p>The simulation stopped with an error, so there is no result.</p>
          <button
            type="button"
            className="button is-quiet"
            onClick={() => {
              setSteps(null);
              run();
              // This button is gone now.
              heading.current?.focus();
            }}
          >
            Try again
          </button>
        </div>
      ) : !step || !Array.isArray(steps) ? (
        <p className="hint">Making keys for new sample users</p>
      ) : (
        <div className="player-run">
          {/* Above everything that changes its height, so that no button moves away. */}
          <div
            ref={controls}
            className="player-controls"
            role="group"
            aria-label="Controls"
            onKeyDown={onKeyDown}
          >
            <button
              type="button"
              className="button is-quiet"
              onClick={isPlaying ? pause : motion === 'play' ? resume : play}
            >
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            {/* Not "disabled", or the focus would be lost when it switches itself off. */}
            <button
              type="button"
              className="button is-quiet"
              aria-disabled={index === 0}
              onClick={() => {
                if (index > 0) show({ index: index - 1, motion: 'still' });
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
            <button
              type="button"
              className="button is-quiet"
              aria-disabled={index === 0 && motion === 'still'}
              onClick={() => {
                show(FIRST);
              }}
            >
              Restart
            </button>
            <div className="player-progress">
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
                      <span className="step-number">
                        <span className="visually-hidden">Step </span>
                        {number + 1}
                        <span className="visually-hidden">: {one.title}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
              <label className="speed">
                <span>Speed</span>
                <select
                  value={speed}
                  onChange={({ target }) => {
                    changeSpeed(Number(target.value));
                  }}
                >
                  {SPEEDS.map((value) => (
                    <option key={value} value={value}>
                      {value}×
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <span className="reading" aria-hidden />
          </div>
          <div ref={caption} className="caption" aria-live="polite">
            <p className="hint">
              Step {index + 1} of {steps.length}
              {notice !== undefined && `, ${kind}`}
            </p>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
          </div>
          <Stage
            step={step}
            before={steps[index - 1]}
            people={people}
            lanes={Math.max(...steps.map((one) => movesOf(one).length))}
          />
          {step.log && <KeyLogView log={step.log} />}
          {step.outcome && (
            <Outcome
              title={step.outcome.title}
              {...(step.outcome.attack && { attack: step.outcome.attack })}
            >
              {step.outcome.text}
            </Outcome>
          )}
          {isAtEnd && (
            <div className="finished">
              <p>
                <strong>That was the last step.</strong>
              </p>
              {options && (
                <button
                  type="button"
                  className="button is-quiet"
                  onClick={() => {
                    choose(!isProtected);
                    heading.current?.focus();
                  }}
                >
                  Compare: {isProtected ? options.unprotected : options.protected}
                </button>
              )}
              {next && (
                <a className="button is-quiet" href={next.link}>
                  Next: {next.title}
                </a>
              )}
            </div>
          )}
        </div>
      )}
      {attack && (
        <section className="summary" aria-labelledby={`${id}-summary`}>
          <h3 id={`${id}-summary`}>The attack in short</h3>
          <dl className="questions">
            <Point name="What the attacker wants" texts={[attack.goal]} />
            <Point name="What the attacker does" texts={[attack.action]} />
            <Point name="What should stop it" texts={[attack.defense]} />
            {step?.data && Array.isArray(steps) && (
              <>
                <Point
                  name="What really happened"
                  texts={steps.flatMap(({ outcome }) =>
                    outcome?.attack
                      ? [`${outcome.attack === 'blocked' ? 'Stopped' : 'Worked'}: ${outcome.title}`]
                      : [],
                  )}
                  isResult
                />
                <Point name="What the attacker saw" texts={step.data.visible} isResult />
                <Point name="What stayed protected" texts={step.data.safe} isResult />
              </>
            )}
          </dl>
          {!step?.data && (
            <p className="hint">What really happened stands here at the last step.</p>
          )}
        </section>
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
      {about && (
        <section aria-labelledby={`${id}-about`}>
          <h3 id={`${id}-about`}>What to know about key logs</h3>
          <dl className="questions">
            {about.map(({ question, answer }) => (
              <div key={question}>
                <dt>{question}</dt>
                <dd>{answer}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </article>
  );
}

function Point({
  name,
  texts,
  isResult = false,
}: {
  name: string;
  texts: string[];
  /** Comes after the end of the last step, and not before. */
  isResult?: boolean;
}) {
  return (
    <div className={isResult ? 'summary-result' : undefined}>
      <dt>{name}</dt>
      {texts.map((text) => (
        <dd key={text}>{text}</dd>
      ))}
    </div>
  );
}

function Stage({
  step,
  before,
  people,
  lanes,
}: {
  step: Step;
  before: Step | undefined;
  people: Walkthrough['people'];
  /** Room for the most messages in any step, so that the cards stay where they are. */
  lanes: number;
}) {
  const moves = movesOf(step);
  const card = (place: Place | 'below', { name, role }: Person, items: Item[], before: Item[]) => (
    <section
      key={place}
      className={`person is-${place} ${kindOf({ name, role })} ${moves.some(({ from, to }) => from === place || to === place) ? 'is-active' : ''}`}
      aria-label={`${name}’s view`}
    >
      <h4>{name}</h4>
      <p className="hint">{role}</p>
      <Items items={items} before={before} />
    </section>
  );
  return (
    <div className="stage" style={{ '--lanes': Math.max(1, lanes) } as CSSProperties}>
      {moves.map(({ from, to, label }, index) => (
        <p
          key={index}
          className={`move from-${from} to-${to}`}
          style={{ '--lane': lanes - moves.length + index + 1 } as CSSProperties}
        >
          <span className="visually-hidden">
            {people[from].name} to {people[to].name}:{' '}
          </span>
          <span className="packet">{label}</span>
        </p>
      ))}
      {PLACES.map((place) => card(place, people[place], step[place], before?.[place] ?? []))}
      {people.below && card('below', people.below, step.below ?? [], before?.below ?? [])}
    </div>
  );
}

/** Who is dangerous here. The role below the name says the same in words. */
function kindOf({ name, role }: { name: string; role: string }): string {
  if (/attack/i.test(role)) return 'is-attacker';
  return name === 'Server' ? 'is-server' : '';
}

function Items({ items, before }: { items: Item[]; before: Item[] }) {
  if (items.length === 0) return <p className="hint">Nothing happens here</p>;
  return (
    <dl>
      {items.map(({ label, value, state, after }) => {
        const was = before.find((other) => other.label === label)?.value;
        return (
          // The marks for what changed are only for animate-step.ts.
          <div
            key={label}
            className={state && `is-${state}`}
            data-changed={was === value ? undefined : ''}
            data-after={after}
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
