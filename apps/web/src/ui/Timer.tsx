import { type SubmitEvent, useId, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { isLifetime } from '../client/content.ts';
import { useAttempt } from './attempt.ts';
import { Icon } from './Icon.tsx';
import { useShown } from './MessageActions.tsx';
import { useTimer } from './hooks.ts';
import { UNITS, describeTime } from './texts.ts';

const DAY = 24 * 60 * 60;
const CHOICES = [null, 60, 60 * 60, DAY, 7 * DAY, 30 * DAY];

interface TimerProps {
  client: ChatClient;
  chat: string;
  /** False in groups where someone else decides, and where nothing can be sent. */
  canChange: boolean;
}

/** For the details of a chat. */
export function TimerSection({ client, chat, canChange }: TimerProps) {
  const timer = useTimer(client, chat);
  const [opened, setOpened] = useState(0);
  if (timer === undefined) return null;
  return (
    <section>
      <h3>Disappearing messages</h3>
      <p className="hint">
        {timer === null
          ? 'Off. Messages stay until someone deletes them.'
          : `New messages are deleted ${describeTime(timer)} after they were sent or read.`}
      </p>
      {canChange && (
        <button
          type="button"
          className="button is-quiet"
          onClick={() => {
            setOpened(opened + 1);
          }}
        >
          <Icon name="timer" />
          Set timer
        </button>
      )}
      {opened > 0 && <TimerDialog key={opened} client={client} chat={chat} timer={timer} />}
    </section>
  );
}

/** For the top of a chat. On narrow screens it only appears once a timer is set. */
export function TimerButton({ client, chat, canChange }: TimerProps) {
  const timer = useTimer(client, chat);
  const [opened, setOpened] = useState(0);
  if (timer === undefined || (timer === null && !canChange)) return null;
  const text =
    timer === null ? 'Set a timer for messages' : `Messages disappear after ${describeTime(timer)}`;
  return (
    <>
      <button
        type="button"
        className={timer === null ? 'icon-button timer-button' : 'icon-button timer-button is-set'}
        disabled={!canChange}
        onClick={() => {
          setOpened(opened + 1);
        }}
      >
        <Icon name="timer" />
        <span className="visually-hidden">{text}</span>
      </button>
      {opened > 0 && <TimerDialog key={opened} client={client} chat={chat} timer={timer} />}
    </>
  );
}

/** Stays when it is closed, so that it can fade out. A new key opens a new one. */
function TimerDialog({
  client,
  chat,
  timer,
}: {
  client: ChatClient;
  chat: string;
  timer: number | null;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const attempt = useAttempt();
  useShown(dialog);
  const isListed = CHOICES.includes(timer);
  const [choice, setChoice] = useState<number | null | 'other'>(isListed ? timer : 'other');
  const [amount, setAmount] = useState(() => splitTime(isListed ? 12 * 60 * 60 : (timer ?? 0)));
  const [error, setError] = useState<string | null>(null);
  const close = () => dialog.current?.close();

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const seconds = choice === 'other' ? Number(amount.count) * amount.unit : choice;
    if (seconds !== null && !isLifetime(seconds)) {
      setError('Choose a time between 5 seconds and one year.');
      return;
    }
    close();
    if (seconds !== timer) attempt(client.setTimer(chat, seconds));
  };

  return (
    <dialog ref={dialog} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Set timer</h2>
      <p>
        New messages disappear for everyone in this chat. For the sender, the time starts when a
        message is sent. For everyone else, it starts when they read it.
      </p>
      <form className="form" onSubmit={submit}>
        <fieldset className="pick-list">
          <legend className="visually-hidden">How long messages stay</legend>
          {CHOICES.map((seconds) => (
            <label key={seconds}>
              <input
                type="radio"
                name="timer"
                checked={choice === seconds}
                onChange={() => {
                  setChoice(seconds);
                }}
              />
              {seconds === null ? 'Off' : describeTime(seconds)}
            </label>
          ))}
          <label>
            <input
              type="radio"
              name="timer"
              checked={choice === 'other'}
              onChange={() => {
                setChoice('other');
              }}
            />
            Custom time{' '}
          </label>
        </fieldset>
        {choice === 'other' && (
          <div className="other-time">
            <label htmlFor={`${id}-count`} className="visually-hidden">
              How many
            </label>
            <input
              id={`${id}-count`}
              type="number"
              inputMode="numeric"
              min={1}
              value={amount.count}
              aria-describedby={`${id}-error`}
              onChange={({ target }) => {
                setAmount({ ...amount, count: target.value });
              }}
            />
            <label htmlFor={`${id}-unit`} className="visually-hidden">
              Unit
            </label>
            <select
              id={`${id}-unit`}
              value={amount.unit}
              onChange={({ target }) => {
                setAmount({ ...amount, unit: Number(target.value) });
              }}
            >
              {UNITS.toReversed().map(([name, unit]) => (
                <option key={name} value={unit}>
                  {name}s
                </option>
              ))}
            </select>
          </div>
        )}
        <p id={`${id}-error`} className="error" role="alert">
          {error}
        </p>
        <p className="hint">
          People can still copy or photograph a message before it disappears. A device that is off
          or locked deletes it when the app is next opened.
        </p>
        <div className="dialog-actions">
          <button type="button" className="button is-quiet" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button">
            {' '}
            Set timer{' '}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** In the largest unit that fits exactly. */
function splitTime(seconds: number): { count: string; unit: number } {
  const [, unit] = UNITS.find(([, size]) => seconds % size === 0) ?? ['second', 1];
  return { count: String(seconds / unit), unit };
}
