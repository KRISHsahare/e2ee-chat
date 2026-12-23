import { type SubmitEvent, useId, useRef, useState } from 'react';
import { ApiError } from '../client/errors.ts';
import { isUsername } from '../client/username.ts';
import { Brand } from './Brand.tsx';
import { USERNAME_RULE, cleanUsername } from './usernames.ts';

interface SignUpScreenProps {
  lostUsername: string | null;
  onSignUp: (username: string) => Promise<void>;
}

export function SignUpScreen({ lostUsername, onSignUp }: SignUpScreenProps) {
  const [username, setUsername] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const errorId = useId();

  const fail = (message: string) => {
    setError(message);
    input.current?.focus();
  };

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (isBusy) return;
    const name = cleanUsername(username);
    if (!isUsername(name)) {
      fail('That username does not fit the rule above.');
      return;
    }
    setError(null);
    setIsBusy(true);
    try {
      await onSignUp(name);
    } catch (reason) {
      setIsBusy(false);
      fail(describeError(reason, name));
    }
  };

  return (
    <main className="sign-up">
      <div className="sign-up-intro">
        <Brand />
        <h1>Messages only the two of you can read</h1>
        <p>
          Your browser encrypts each message before it leaves. The server passes it on without being
          able to read it.
        </p>
        <p>
          <a href="/lab.html">See how that works in the Security Lab</a>
        </p>
      </div>

      <form className="sign-up-form" onSubmit={(event) => void submit(event)} noValidate>
        {lostUsername !== null && (
          <p className="warning" role="alert">
            The keys for {lostUsername} are no longer in this browser, so that account cannot be
            opened. Create a new one to continue.
          </p>
        )}
        <label htmlFor="username">Choose a username</label>
        <input
          ref={input}
          id="username"
          name="username"
          value={username}
          onChange={(event) => {
            setUsername(event.target.value);
          }}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
          aria-describedby={`${hintId} ${errorId}`}
          aria-invalid={error !== null}
        />
        <p id={hintId} className="hint">
          {USERNAME_RULE}.
        </p>
        <p id={errorId} className="error" role="alert">
          {error}
        </p>

        <div className="warning">
          <h2>This browser holds your only copy</h2>
          <p>
            There is no password and no backup. If you clear this browser’s data, you lose your
            account and all your messages. Private windows delete them when you close them.
          </p>
        </div>

        <button type="submit" className="button" aria-disabled={isBusy}>
          {isBusy ? 'Creating your keys' : 'Create account'}
        </button>
        <p className="hint">
          This is an educational project and has not been audited. Do not use it for real secrets.
        </p>
      </form>
    </main>
  );
}

function describeError(error: unknown, username: string): string {
  if (error instanceof ApiError) {
    if (error.code === 'username_taken') return `${username} is taken. Choose another username.`;
    if (error.status === 429) return 'Too many sign-ups from this network. Try again in an hour.';
  }
  return 'The account could not be created. Check your connection and try again.';
}
