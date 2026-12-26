import { DecryptionError, InvalidMessageError } from '@e2ee-chat/crypto';
import { type SubmitEvent, useState } from 'react';
import { ApiError } from '../client/errors.ts';

interface RecoverAccountProps {
  onRecover: (file: Uint8Array<ArrayBuffer>, code: string) => Promise<void>;
  onBack: () => void;
}

/** For someone whose first device is lost, but who has its recovery file. */
export function RecoverAccount({ onRecover, onBack }: RecoverAccountProps) {
  const [file, setFile] = useState<File>();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (isBusy) return;
    if (!file || code.trim() === '') {
      setError('Choose the file and enter its code.');
      return;
    }
    setError('');
    setIsBusy(true);
    try {
      await onRecover(new Uint8Array(await file.arrayBuffer()), code);
    } catch (reason) {
      setError(explain(reason));
      setIsBusy(false);
    }
  };

  return (
    <form className="sign-up-form" onSubmit={(event) => void submit(event)} noValidate>
      <h2>Recover an account</h2>
      <p>
        This moves the account to this browser and shuts out every other device of it. Your contacts
        have to accept your new keys. You can restore your chats from a backup afterwards.
      </p>
      <label htmlFor="recovery-file">Recovery file</label>
      <input
        id="recovery-file"
        type="file"
        autoFocus
        onChange={({ target }) => {
          setFile(target.files?.[0]);
        }}
      />
      <label htmlFor="recovery-code">Recovery code</label>
      <input
        id="recovery-code"
        value={code}
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        aria-describedby="recovery-error"
        onChange={({ target }) => {
          setCode(target.value);
        }}
      />
      <p id="recovery-error" className="error" role="alert">
        {error}
      </p>
      <div className="button-row">
        <button type="submit" className="button" aria-disabled={isBusy}>
          {isBusy ? 'Making new keys' : 'Recover the account'}
        </button>
        {!isBusy && (
          <button type="button" className="button is-quiet" onClick={onBack}>
            Back
          </button>
        )}
      </div>
    </form>
  );
}

function explain(error: unknown): string {
  if (error instanceof DecryptionError) {
    return 'The code does not fit this file, or the file was changed. Nothing has happened.';
  }
  if (error instanceof InvalidMessageError) {
    return 'This is not a recovery file. A backup of your chats cannot bring back an account.';
  }
  if (error instanceof ApiError && error.status === 429) {
    return 'Too many attempts from this network. Try again later. It can take up to an hour.';
  }
  if (error instanceof ApiError && error.status < 500) {
    return 'The server refused this file. A newer one has replaced it, it was used already, or the account no longer exists.';
  }
  console.error(error);
  return 'That did not work. Check your connection and try again with the same file and code.';
}
