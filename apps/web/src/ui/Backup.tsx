import { DecryptionError, InvalidMessageError } from '@e2ee-chat/crypto';
import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { InvalidBackupError, WrongPassphraseError } from '../client/errors.ts';
import { useAttempt } from './attempt.ts';
import { CopyButton } from './CopyButton.tsx';
import { countOf } from './texts.ts';

interface Made {
  code: string;
  url: string;
  name: string;
}

export function Backup({ client }: { client: ChatClient }) {
  const attempt = useAttempt();
  const [made, setMade] = useState<Made | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);

  // The browser would keep the file in memory until the page closes.
  useEffect(
    () => () => {
      if (made) URL.revokeObjectURL(made.url);
    },
    [made],
  );

  const make = async (passphrase?: string) => {
    setIsBusy(true);
    try {
      const { code, file } = await client.makeBackup(passphrase);
      setIsAsking(false);
      const url = URL.createObjectURL(new Blob([file], { type: 'application/octet-stream' }));
      setMade({ code, url, name: `aegis-backup-${new Date().toISOString().slice(0, 10)}.aegis` });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <section className="panel" aria-labelledby="backup-title">
      <h3 ref={title} id="backup-title" tabIndex={-1}>
        Backup
      </h3>
      <p>
        An encrypted file with your chats, contacts, groups and settings. It has no private keys, so
        it cannot be used to write in your name, and it does not bring back your username.
      </p>
      {made ? (
        <MadeBackup
          made={made}
          onDone={() => {
            title.current?.focus({ preventScroll: true }); // The button is about to disappear.
            setMade(null);
          }}
        />
      ) : (
        <div className="button-row">
          <button
            type="button"
            className="button"
            aria-disabled={isBusy}
            onClick={() => {
              if (client.hasPassphrase) setIsAsking(true);
              else if (!isBusy) attempt(make());
            }}
          >
            {isBusy ? 'Encrypting' : 'Make a backup'}
          </button>
          {!isRestoring && (
            <button
              type="button"
              className="button is-quiet"
              onClick={() => {
                setIsRestoring(true);
              }}
            >
              Restore a backup
            </button>
          )}
        </div>
      )}
      {isAsking && !made && (
        <ConfirmPassphrase
          isBusy={isBusy}
          onConfirm={make}
          onCancel={() => {
            setIsAsking(false);
          }}
        />
      )}
      {isRestoring && !made && <RestoreForm client={client} />}
    </section>
  );
}

/** A backup takes out everything at once, so an unlocked browser is not enough. */
function ConfirmPassphrase({
  isBusy,
  onConfirm,
  onCancel,
}: {
  isBusy: boolean;
  onConfirm: (passphrase: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState('');
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (isBusy) return;
    setError('');
    try {
      await onConfirm(passphrase);
    } catch (reason) {
      if (!(reason instanceof WrongPassphraseError)) console.error(reason);
      setError(
        reason instanceof WrongPassphraseError
          ? 'That is not your passphrase.'
          : 'The backup could not be made. Reload the page and try again.',
      );
    }
  };
  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="backup-passphrase">Your passphrase</label>
      <input
        id="backup-passphrase"
        type="password"
        value={passphrase}
        autoComplete="current-password"
        autoFocus
        aria-describedby="backup-passphrase-hint backup-passphrase-error"
        onChange={({ target }) => {
          setPassphrase(target.value);
        }}
      />
      <p id="backup-passphrase-hint" className="hint">
        Asked again, because a backup contains all your chats.
      </p>
      <p id="backup-passphrase-error" className="error" role="alert">
        {error}
      </p>
      <div className="button-row">
        <button type="submit" className="button" aria-disabled={isBusy}>
          {isBusy ? 'Encrypting' : 'Encrypt the backup'}
        </button>
        <button type="button" className="button is-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The code is shown only here, and kept nowhere. */
function MadeBackup({ made, onDone }: { made: Made; onDone: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  const [isKept, setIsKept] = useState(false);
  useEffect(() => {
    title.current?.focus();
  }, []);

  return (
    <div className="made-backup">
      <h4 ref={title} tabIndex={-1}>
        Your recovery code
      </h4>
      <p className="confirmation" role="status">
        The encrypted file is ready. The app keeps no copy of it, so download it now.
      </p>
      <p className="recovery-code">
        {made.code.split('-').map((group, index) => (
          <span key={index}>{group} </span>
        ))}
      </p>
      <p>
        Only this code opens the file. It is shown once and stored nowhere. Write it down, and keep
        it away from the file. Whoever has both can read everything.
      </p>
      <div className="button-row">
        <a className="button" href={made.url} download={made.name}>
          Download the file
        </a>
        <CopyButton text={made.code} label="Copy code" />
      </div>
      <label className="toggle">
        <input
          type="checkbox"
          checked={isKept}
          onChange={({ target }) => {
            setIsKept(target.checked);
          }}
        />
        I have the file and the code
      </label>
      <button type="button" className="button is-quiet" disabled={!isKept} onClick={onDone}>
        Done
      </button>
    </div>
  );
}

function RestoreForm({ client }: { client: ChatClient }) {
  const [file, setFile] = useState<File>();
  const [code, setCode] = useState('');
  const [result, setResult] = useState<{ isError: boolean; text: string }>();
  const [isBusy, setIsBusy] = useState(false);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (isBusy) return;
    if (!file || code.trim() === '') {
      setResult({ isError: true, text: 'Choose the file and enter its code.' });
      return;
    }
    setResult(undefined);
    setIsBusy(true);
    try {
      const { chats, messages } = await client.restoreBackup(
        new Uint8Array(await file.arrayBuffer()),
        code,
      );
      setResult({
        isError: false,
        text:
          chats === 0
            ? 'All chats from this backup are here already.'
            : `Restored ${countOf(chats, 'chat')} with ${countOf(messages, 'message')}.`,
      });
      setCode('');
    } catch (error) {
      setResult({ isError: true, text: explain(error) });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="backup-file">Backup file</label>
      <input
        id="backup-file"
        type="file"
        onChange={({ target }) => {
          setFile(target.files?.[0]);
        }}
      />
      <label htmlFor="backup-code">Recovery code</label>
      <input
        id="backup-code"
        value={code}
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        aria-describedby="backup-hint backup-result"
        onChange={({ target }) => {
          setCode(target.value);
        }}
      />
      <p id="backup-hint" className="hint">
        Chats that are here already stay as they are. Restored groups can only be read.
      </p>
      <p
        id="backup-result"
        className={result?.isError ? 'error' : ''}
        role={result?.isError ? 'alert' : 'status'}
      >
        {result?.isError ? result.text : <span className="confirmation">{result?.text}</span>}
      </p>
      <button type="submit" className="button" aria-disabled={isBusy}>
        {isBusy ? 'Restoring' : 'Restore'}
      </button>
    </form>
  );
}

function explain(error: unknown): string {
  if (error instanceof DecryptionError) {
    return 'The code does not fit this file, or the file was changed. Nothing was restored.';
  }
  if (error instanceof InvalidMessageError || error instanceof InvalidBackupError) {
    return 'This file is not a backup that this app can read. Nothing was restored.';
  }
  console.error(error);
  return 'The backup could not be saved in this browser. Check that the disk is not full, then try again.';
}
