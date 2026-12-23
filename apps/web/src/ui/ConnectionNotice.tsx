import { useRef } from 'react';
import type { ChatClient, ConnectionStatus } from '../client/chat-client.ts';
import { useStatus } from './hooks.ts';

const STATUS_TEXT: Record<ConnectionStatus, string> = {
  online: 'Connected',
  connecting: 'Connecting',
  offline: 'Offline. Reconnecting soon',
  refused: 'The server does not know this account',
};

interface ConnectionNoticeProps {
  client: ChatClient;
  onDeleteAccount: () => void;
}

export function ConnectionNotice({ client, onDeleteAccount }: ConnectionNoticeProps) {
  const status = useStatus(client);
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <>
      <p role="status" className={`connection is-${status}`}>
        {STATUS_TEXT[status]}
      </p>
      {status === 'refused' && (
        <button type="button" className="text-button" onClick={() => dialog.current?.showModal()}>
          Delete this account
        </button>
      )}
      <dialog ref={dialog} aria-labelledby="delete-title">
        <h2 id="delete-title">Delete {client.username} from this browser?</h2>
        <p>This deletes the account’s keys and all its messages. It cannot be undone.</p>
        <div className="dialog-actions">
          <button type="button" className="button is-quiet" onClick={() => dialog.current?.close()}>
            Keep it
          </button>
          <button type="button" className="button is-danger" onClick={onDeleteAccount}>
            Delete account
          </button>
        </div>
      </dialog>
    </>
  );
}
