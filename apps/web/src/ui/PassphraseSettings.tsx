import { countOf } from './texts.ts';
import { type SubmitEvent, useId, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { WrongPassphraseError } from '../client/errors.ts';
import type { Settings } from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { Icon } from './Icon.tsx';

/** A slow function protects it, but only if it cannot be guessed. */
const MIN_LENGTH = 12;
const LOCK_CHOICES = [
  [1, '1 minute'],
  [5, '5 minutes'],
  [15, '15 minutes'],
  [60, '1 hour'],
  [0, 'Never'],
] as const;

type Task = 'set' | 'change' | 'remove';

const DONE: Record<Task, string> = {
  set: 'What this browser stores is now encrypted. Your private keys are not.',
  change: 'The passphrase was changed. The old one no longer works.',
  remove: 'What this browser stores is no longer encrypted.',
};

interface PassphraseSettingsProps {
  client: ChatClient;
  settings: Settings;
  onLock: () => void;
}

export function PassphraseSettings({ client, settings, onLock }: PassphraseSettingsProps) {
  const attempt = useAttempt();
  const [task, setTask] = useState<Task | null>(null);
  const [done, setDone] = useState<Task | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const { hasPassphrase } = client;
  const close = () => {
    title.current?.focus({ preventScroll: true }); // The form is about to disappear.
    setTask(null);
  };
  const open = (next: Task) => () => {
    setDone(null);
    setTask(next);
  };

  return (
    <section className="panel" aria-labelledby="passphrase-title">
      <h3 ref={title} id="passphrase-title" tabIndex={-1}>
        Passphrase
      </h3>
      {hasPassphrase ? (
        <p>
          Your messages, contacts and settings are encrypted in this browser. After a reload, or
          when you lock the app, it asks for the passphrase.
        </p>
      ) : (
        <p>
          Without one, anybody who can use this browser, or copy its files, can read your messages.
          With one, they are encrypted until you enter it.
        </p>
      )}

      {done && (
        <p className="confirmation" role="status">
          {DONE[done]}
        </p>
      )}
      {task ? (
        <PassphraseForm
          key={task}
          client={client}
          task={task}
          onCancel={close}
          onDone={() => {
            close();
            setDone(task);
          }}
        />
      ) : hasPassphrase ? (
        <>
          <div className="button-row">
            <button type="button" className="button" onClick={onLock}>
              <Icon name="lock" />
              Lock now
            </button>
            <button type="button" className="button is-quiet" onClick={open('change')}>
              Change passphrase
            </button>
            <button type="button" className="button is-quiet" onClick={open('remove')}>
              Remove passphrase
            </button>
          </div>
          <fieldset className="themes">
            <legend className="is-small">Lock when I have not used the app for</legend>
            {LOCK_CHOICES.map(([minutes, label]) => (
              <label key={minutes}>
                <input
                  type="radio"
                  name="lock-after"
                  checked={settings.lockAfter === minutes}
                  onChange={() => {
                    attempt(client.changeSettings({ lockAfter: minutes }));
                  }}
                />
                {label}
              </label>
            ))}
          </fieldset>
        </>
      ) : (
        <button type="button" className="button" onClick={open('set')}>
          <Icon name="lock" />
          Set a passphrase
        </button>
      )}
      <p className="hint">
        It does not cover everything. Usernames, times and your private keys are stored without it.
        The page can use those keys but never read them. While the app is unlocked, the passphrase
        protects nothing.
      </p>
    </section>
  );
}

const BUTTONS: Record<Task, [idle: string, busy: string]> = {
  set: ['Encrypt my data', 'Encrypting'],
  change: ['Change passphrase', 'Changing'],
  remove: ['Store without encryption', 'Decrypting'],
};

function PassphraseForm({
  client,
  task,
  onCancel,
  onDone,
}: {
  client: ChatClient;
  task: Task;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [isShown, setIsShown] = useState(false);
  /** With the field that it is about, if it is about one. */
  const [error, setError] = useState<{ text: string; field?: string } | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const id = useId();

  const fail = (field: string, text: string) => {
    setError({ text, field });
    document.getElementById(id + field)?.focus();
  };
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (isBusy) return;
    if (task !== 'remove') {
      if (next.length < MIN_LENGTH) {
        fail('next', `Use at least ${String(MIN_LENGTH)} characters.`);
        return;
      }
      if (next !== again) {
        fail('again', 'The two new passphrases are not the same.');
        return;
      }
    }
    setError(null);
    setIsBusy(true);
    try {
      if (task === 'set') await client.setPassphrase(next);
      else if (task === 'change') await client.changePassphrase(current, next);
      else await client.removePassphrase(current);
      onDone();
    } catch (reason) {
      setIsBusy(false);
      if (reason instanceof WrongPassphraseError) {
        fail('current', 'That is not your current passphrase.');
      } else {
        console.error(reason);
        setError({ text: 'That did not work. Check that the disk is not full, then try again.' });
      }
    }
  };

  const field = (
    name: string,
    label: string,
    value: string,
    set: (value: string) => void,
    autoComplete: string,
  ) => (
    <>
      <label htmlFor={id + name}>{label}</label>
      <input
        id={id + name}
        type={isShown ? 'text' : 'password'}
        value={value}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-describedby={`${id}hint ${id}error`}
        aria-invalid={error?.field === name}
        onChange={({ target }) => {
          set(target.value);
          setError(null);
        }}
      />
    </>
  );

  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      {task !== 'set' &&
        field('current', 'Current passphrase', current, setCurrent, 'current-password')}
      {task !== 'remove' && (
        <>
          {field('next', 'New passphrase', next, setNext, 'new-password')}
          {field('again', 'New passphrase again', again, setAgain, 'new-password')}
          <p id={`${id}hint`} className="hint">
            At least {MIN_LENGTH} characters. Four or five random words are easy to remember and
            hard to guess. If you forget it, nobody can open your messages again, so write it down.
          </p>
        </>
      )}
      {next !== '' && (
        <p className="hint">
          {next.length < MIN_LENGTH
            ? `${countOf(MIN_LENGTH - next.length, 'more character')} needed.`
            : again === ''
              ? 'Long enough. Now enter it again.'
              : again === next
                ? 'Both are the same.'
                : 'The two are not the same yet.'}
        </p>
      )}
      <label className="toggle">
        <input
          type="checkbox"
          checked={isShown}
          onChange={({ target }) => {
            setIsShown(target.checked);
          }}
        />
        Show what I type
      </label>
      <p id={`${id}error`} className="error" role="alert">
        {error?.text}
      </p>
      <div className="button-row">
        <button type="submit" className="button" aria-disabled={isBusy}>
          {BUTTONS[task][isBusy ? 1 : 0]}
        </button>
        {!isBusy && (
          <button type="button" className="button is-quiet" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
