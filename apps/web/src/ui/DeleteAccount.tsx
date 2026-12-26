import { type RefObject, useId, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';

interface DeleteAccountProps {
  client: ChatClient;
  dialog: RefObject<HTMLDialogElement | null>;
  /** Deletes what is in this browser. */
  onDelete: () => void;
}

/** Deletes the account on the server first, because nobody can once its keys are gone. */
export function DeleteAccount({ client, dialog, onDelete }: DeleteAccountProps) {
  const titleId = useId();
  const [state, setState] = useState<'asking' | 'deleting' | 'failed'>('asking');

  const deleteAll = async () => {
    // A linked browser cannot delete the account, and does not have to ask the server.
    if (client.isLinked) {
      onDelete();
      return;
    }
    setState('deleting');
    try {
      await client.deleteAccount();
    } catch (error) {
      console.error(error);
      setState('failed');
      return;
    }
    onDelete();
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={() => {
        setState('asking');
      }}
    >
      <h2 id={titleId}>
        {client.isLinked ? 'Delete everything in this browser?' : `Delete ${client.username}?`}
      </h2>
      {client.isLinked ? (
        <p>
          This deletes the keys and messages that are in this browser. It cannot be undone. Your
          account and your other devices keep what they have. Also remove this device from the list
          on your first device, if it is still there.
        </p>
      ) : (
        <p>
          This deletes the account’s keys and all its messages from this browser, and its public
          keys and waiting messages from the server. It cannot be undone. The username stays taken,
          so that nobody can pretend to be you. Your friends keep what you wrote to them.
        </p>
      )}
      {state === 'failed' && (
        <p className="error" role="alert">
          The server did not confirm the deletion, so your data is still in this browser. You can
          try again later, or delete only what is in this browser. Then the account may stay on the
          server, and nobody can delete it there any more.
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="button is-quiet" onClick={() => dialog.current?.close()}>
          {client.isLinked ? 'Keep them' : 'Keep account'}
        </button>
        {state === 'failed' && (
          <button type="button" className="button is-danger" onClick={onDelete}>
            Delete from this browser only
          </button>
        )}
        <button
          type="button"
          className="button is-danger"
          aria-disabled={state === 'deleting'}
          onClick={() => {
            if (state !== 'deleting') void deleteAll();
          }}
        >
          {state === 'failed' ? 'Try deleting again' : 'Delete keys and messages'}
        </button>
      </div>
    </dialog>
  );
}
