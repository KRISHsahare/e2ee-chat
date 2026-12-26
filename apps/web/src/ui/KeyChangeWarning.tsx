import { useRef } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { useAttempt } from './attempt.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Icon } from './Icon.tsx';

interface KeyChangeWarningProps {
  client: ChatClient;
  peer: string;
  /** Whether the user had compared the old keys. */
  wasVerified: boolean;
  /** Whether the old keys had announced this, with a recovery file. */
  isRecovered: boolean;
  onCompare: () => void;
}

/** Takes the place of the message box until the user accepts the new keys. */
export function KeyChangeWarning({
  client,
  peer,
  wasVerified,
  isRecovered,
  onCompare,
}: KeyChangeWarningProps) {
  const attempt = useAttempt();
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <section className="key-change" role="alert">
      <h3>
        <Icon name="shieldAlert" />
        The keys for {peer} have changed
      </h3>
      {isRecovered ? (
        <p>
          The account was moved to a new device with a recovery file that {peer} made earlier.
          Whoever has that file and its code can do this. You cannot send anything until you accept
          the new keys.
        </p>
      ) : (
        <p>
          Someone may be pretending to be {peer} to read your messages. You cannot send anything
          until you accept the new keys.
        </p>
      )}
      {wasVerified && (
        <p>
          <strong>You had compared the old keys with {peer}.</strong> These are different ones.
        </p>
      )}
      <p>
        Meet or call {peer} first, and compare the new safety number. If the numbers differ, or{' '}
        {peer} knows nothing about new keys, do not accept.
      </p>
      <div className="key-change-actions">
        <button type="button" className="button" onClick={onCompare}>
          Show new safety number
        </button>
        <button
          type="button"
          className="button is-danger"
          onClick={() => dialog.current?.showModal()}
        >
          Accept new keys
        </button>
      </div>
      <ConfirmDialog
        dialog={dialog}
        title={`Did you compare the new number with ${peer}?`}
        cancel="Do not accept"
        confirm="Accept the keys"
        onConfirm={() => {
          attempt(client.acceptNewKeys(peer));
        }}
      >
        <p>
          If the keys belong to someone else, that person can read everything you send from now on.
          You cannot go back to the old keys.
        </p>
      </ConfirmDialog>
    </section>
  );
}
