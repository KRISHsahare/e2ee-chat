import { type SubmitEvent, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { WrongPassphraseError } from '../client/errors.ts';
import { Brand } from './Brand.tsx';
import { DeleteAccount } from './DeleteAccount.tsx';

interface LockScreenProps {
  client: ChatClient;
  onUnlock: (passphrase: string) => Promise<void>;
  onDeleteAccount: () => void;
}

export function LockScreen({ client, onUnlock, onDeleteAccount }: LockScreenProps) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (isBusy) return;
    setError(null);
    setIsBusy(true);
    try {
      await onUnlock(passphrase);
    } catch (reason) {
      setIsBusy(false);
      if (reason instanceof WrongPassphraseError) {
        setError('That is not the passphrase. Capital letters and spaces count.');
      } else {
        console.error(reason);
        setError('Your data could not be opened. Reload the page and try again.');
      }
      input.current?.select();
    }
  };

  return (
    <main className="notice-screen">
      <Brand />
      <h1>Locked</h1>
      <p>
        The messages of <strong>{client.username}</strong> are encrypted in this browser. New ones
        wait on the server until you unlock.
      </p>
      <form className="form" onSubmit={(event) => void submit(event)}>
        <label htmlFor="passphrase">Passphrase</label>
        <input
          ref={input}
          id="passphrase"
          type="password"
          value={passphrase}
          autoComplete="current-password"
          autoFocus
          aria-describedby="passphrase-error"
          aria-invalid={error !== null}
          onChange={({ target }) => {
            setPassphrase(target.value);
          }}
        />
        <p id="passphrase-error" className="error" role="alert">
          {error}
        </p>
        <button type="submit" className="button" aria-disabled={isBusy}>
          {isBusy ? 'Unlocking' : 'Unlock'}
        </button>
      </form>
      <details className="forgotten">
        <summary>I forgot the passphrase</summary>
        <p>
          Nobody can recover it, and without it nobody can open the messages in this browser.{' '}
          {client.isLinked
            ? 'You can delete what is here, and link this browser again. Your account and your other devices are not affected.'
            : 'You can delete the account, create a new one, and restore your chats there if you made a backup.'}
        </p>
        <button
          type="button"
          className="button is-danger"
          onClick={() => deleteDialog.current?.showModal()}
        >
          {client.isLinked ? 'Delete everything here' : 'Delete account'}
        </button>
      </details>
      <DeleteAccount client={client} dialog={deleteDialog} onDelete={onDeleteAccount} />
    </main>
  );
}
