import { type SubmitEvent, useEffect, useId, useRef, useState } from 'react';
import { ApiError } from '../client/errors.ts';
import { isUsername } from '../client/username.ts';
import { APP_NAME, Brand } from './Brand.tsx';
import { startsEmpty } from './install.ts';
import { LinkForm } from './LinkBrowser.tsx';
import { RecoverAccount } from './RecoverAccount.tsx';
import { USERNAME_RULE, cleanUsername } from './usernames.ts';

/** The example text, encrypted once by the Security Lab with keys that no longer exist. */
const EXAMPLE_CIPHERTEXT =
  '65a5b11d175ad37ebd2bd4d17bf8b6ca5f2036b2c5e8e600b510af0bc4cdf8431e7a6ccf0a0d8853882e29c91c530a118ae7a34713f60023f182df8212c97d2dac8d646ecaea1599ca';

interface SignUpScreenProps {
  lostUsername: string | null;
  onSignUp: (username: string) => Promise<void>;
  isLinkingOn: () => Promise<boolean>;
  /** With the code that another device shows. */
  onLink: (code: string) => void;
  /** With a file that the lost device made, and its code. */
  onRecover: (file: Uint8Array<ArrayBuffer>, code: string) => Promise<void>;
}

export function SignUpScreen({
  lostUsername,
  onSignUp,
  isLinkingOn,
  onLink,
  onRecover,
}: SignUpScreenProps) {
  const [canLink, setCanLink] = useState(false);
  const [form, setForm] = useState<'new' | 'link' | 'recover'>('new');
  useEffect(() => {
    let isCurrent = true;
    // Without an answer the button stays away.
    void isLinkingOn().then(
      (isOn) => {
        if (isCurrent) setCanLink(isOn);
      },
      () => undefined,
    );
    return () => {
      isCurrent = false;
    };
  }, [isLinkingOn]);
  const [username, setUsername] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const errorId = useId();

  const fits = isUsername(cleanUsername(username));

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
      </div>

      {form === 'link' ? (
        <LinkForm
          onLink={onLink}
          onBack={() => {
            setForm('new');
          }}
        />
      ) : form === 'recover' ? (
        <RecoverAccount
          onRecover={onRecover}
          onBack={() => {
            setForm('new');
          }}
        />
      ) : (
        <form className="sign-up-form" onSubmit={(event) => void submit(event)} noValidate>
          {lostUsername !== null && (
            <p className="warning" role="alert">
              The keys for {lostUsername} are no longer in this browser, so that account cannot be
              opened. {canLink && 'If you made a recovery file, use it below. Otherwise create'}
              {!canLink && 'Create'} a new one to continue.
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
              setError(null);
            }}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            aria-describedby={`${hintId} ${errorId}`}
            aria-invalid={error !== null}
          />
          <p id={hintId} className="hint">
            {USERNAME_RULE}.{fits && ' Yours fits.'}
          </p>
          <p id={errorId} className="error" role="alert">
            {error}
          </p>

          {startsEmpty() && (
            <p className="warning">
              On an iPhone or iPad, add {APP_NAME} to the Home Screen first, and create your account
              there. An account made here does not come along.
            </p>
          )}

          <div className="only-copy">
            <h2>This browser holds your only copy</h2>
            <p>
              If you clear this browser’s data, you lose your account and all your messages. Private
              windows delete them when you close them. After signing up you can set a passphrase and
              make backups of your chats, under Security.
            </p>
          </div>

          <button type="submit" className="button" aria-disabled={isBusy}>
            {isBusy ? 'Creating your keys' : 'Create account'}
          </button>
          <p className="hint">
            This is an educational project and has not been audited. Do not use it for real secrets.
          </p>
          {canLink && (
            <>
              <button
                type="button"
                className="button is-quiet"
                onClick={() => {
                  setForm('link');
                }}
              >
                Link this browser to an account you have
              </button>
              <button
                type="button"
                className="button is-quiet"
                onClick={() => {
                  setForm('recover');
                }}
              >
                Recover an account with a file
              </button>
            </>
          )}
        </form>
      )}

      <figure className="sign-up-example">
        <div>
          <h2>You and your friend see</h2>
          <p className="example-text">Meet me at the old bridge at six</p>
        </div>
        <div>
          <h2>The server stores</h2>
          <p className="example-stored">{EXAMPLE_CIPHERTEXT}</p>
        </div>
        <figcaption>
          An example. The server also sees who writes to whom, and when.{' '}
          <a href="/lab.html">Try your own text in the Security Lab</a>
        </figcaption>
      </figure>
    </main>
  );
}

function describeError(error: unknown, username: string): string {
  if (error instanceof ApiError) {
    if (error.code === 'username_taken') return `${username} is taken. Choose another username.`;
    if (error.code === 'server_full') return 'This server has no room for new accounts.';
    if (error.status === 429) {
      return 'Too many attempts from this network. Try again later. It can take up to an hour.';
    }
  }
  return 'The account could not be created. Check your connection and try again.';
}
