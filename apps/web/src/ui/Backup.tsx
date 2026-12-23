import { DecryptionError, InvalidMessageError } from '@e2ee-chat/crypto';
import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { InvalidBackupError } from '../client/errors.ts';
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
  const [isRestoring, setIsRestoring] = useState(false);

  // The browser would keep the file in memory until the page closes.
  useEffect(
    () => () => {
      if (made) URL.revokeObjectURL(made.url);
    },
    [made],
  );

  const make = async () => {
    setIsBusy(true);
    try {
      const { code, file } = await client.makeBackup();
      const url = URL.createObjectURL(new Blob([file], { type: 'application/octet-stream' }));
      setMade({ code, url, name: `aegis-backup-${new Date().toISOString().slice(0, 10)}.aegis` });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <section aria-labelledby="backup-title">
      <h3 id="backup-title">Backup</h3>
      <p>
        An encrypted file with your chats, contacts, groups and settings. It has no private keys, so
        it cannot be used to write in your name, and it does not bring back your username.
      </p>
      {made ? (
        <MadeBackup
          made={made}
          onDone={() => {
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
              if (!isBusy) attempt(make());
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
      {isRestoring && !made && <RestoreForm client={client} />}
    </section>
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
        {result?.text}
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
