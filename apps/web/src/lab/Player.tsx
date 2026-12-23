import { type RefObject, useCallback, useEffect, useId, useState } from 'react';
import { Outcome } from './Outcome.tsx';
import type { Item, Place, Step, Walkthrough } from './walkthrough.ts';

const PLACES: Place[] = ['left', 'middle', 'right'];
const STATES = { new: 'New', gone: 'Deleted', bad: 'Problem', good: 'OK' };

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
  const [index, setIndex] = useState(0);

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

  const choose = (value: boolean) => {
    setIsProtected(value);
    setSteps(null);
    setIndex(0);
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
  const step = Array.isArray(steps) ? steps[index] : undefined;

  return (
    <article className="player" aria-labelledby={`${id}-title`}>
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
          <div className="caption" aria-live="polite">
            <p className="hint">
              Step {index + 1} of {steps.length}
            </p>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
          </div>
          <Stage step={step} people={people} index={index} />
          {step.outcome && (
            <Outcome
              title={step.outcome.title}
              {...(step.outcome.attack && { attack: step.outcome.attack })}
            >
              {step.outcome.text}
            </Outcome>
          )}
          <div className="player-controls">
            <button
              type="button"
              className="button is-quiet"
              disabled={index === 0}
              onClick={() => {
                setIndex(index - 1);
              }}
            >
              Previous step
            </button>
            <button
              type="button"
              className="button"
              onClick={() => {
                setIndex((index + 1) % steps.length);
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
                    onClick={() => {
                      setIndex(number);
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
  people,
  index,
}: {
  step: Step;
  people: Walkthrough['people'];
  index: number;
}) {
  const { move } = step;
  const names = move && ([people[move.from].name, people[move.to].name] as const);
  return (
    <div className="stage">
      {move && names && (
        // A new key starts the movement again.
        <p key={index} className={`move from-${move.from} to-${move.to}`}>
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
          <Items items={step[place]} />
        </section>
      ))}
    </div>
  );
}

function Items({ items }: { items: Item[] }) {
  if (items.length === 0) return <p className="hint">Nothing happens here</p>;
  return (
    <dl>
      {items.map(({ label, value, state }) => (
        <div key={label} className={state && `is-${state}`}>
          <dt>
            {label}
            {state && <span className="state">{STATES[state]}</span>}
          </dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
