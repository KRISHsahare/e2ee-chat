import { type SubmitEvent, useEffect, useId, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { ApiError } from '../client/errors.ts';
import { isUsername } from '../client/username.ts';
import { isFocusLost, peerLink } from './hooks.ts';
import { USERNAME_RULE, cleanUsername } from './usernames.ts';

export function FindUser({
  client,
  hasFocus,
  onFound,
}: {
  client: ChatClient;
  /** Whether it was opened with a button, and not only because there are no chats yet. */
  hasFocus: boolean;
  onFound: () => void;
}) {
  const [input, setInput] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const messageId = useId();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Right after signing up, the keyboard is nowhere. On a phone, its keys would cover the page.
    if (isFocusLost() && matchMedia('(pointer: fine)').matches) field.current?.focus();
  }, []);

  const search = async (event: SubmitEvent) => {
    event.preventDefault();
    if (isBusy) return;
    const username = cleanUsername(input);
    if (!isUsername(username)) {
      setMessage(`${USERNAME_RULE}.`);
    } else if (username === client.username) {
      setMessage('That is your own username.');
    } else {
      setMessage(null);
      setIsBusy(true);
      try {
        if (await client.userExists(username)) {
          onFound();
          location.hash = peerLink(username);
        } else {
          setMessage(`Nobody is called ${username}. Check the spelling.`);
        }
      } catch (error) {
        const isLimited = error instanceof ApiError && error.status === 429;
        setMessage(
          isLimited
            ? 'Too many searches. Try again later. It can take up to an hour.'
            : error instanceof ApiError
              ? 'The server could not look. Try again.'
              : 'No connection to the server. Check yours, then try again.',
        );
      }
      setIsBusy(false);
    }
  };

  return (
    <form role="search" className="find-user" onSubmit={(event) => void search(event)}>
      <label htmlFor="find-user">Find someone by username</label>
      <div className="find-user-row">
        <input
          ref={field}
          id="find-user"
          autoFocus={hasFocus}
          type="search"
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            setMessage(null);
          }}
          placeholder="Exact username"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={messageId}
          aria-invalid={message !== null}
        />
        <button type="submit" className="button is-quiet" aria-disabled={isBusy}>
          {isBusy ? 'Looking' : 'Find'}
        </button>
      </div>
      <p id={messageId} className="error" role="alert">
        {message}
      </p>
    </form>
  );
}
