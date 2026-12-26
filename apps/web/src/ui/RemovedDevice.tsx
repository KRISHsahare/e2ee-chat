import { type ReactNode, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { Brand } from './Brand.tsx';
import { DeleteAccount } from './DeleteAccount.tsx';
import { useStatus } from './hooks.ts';

interface RemovedDeviceProps {
  client: ChatClient;
  /** Deletes what is in this browser. */
  onDelete: () => void;
  /** What a browser shows that was not removed. */
  children: ReactNode;
}

/** A linked browser that the server no longer lets in. Its chats stay until the user deletes them. */
export function RemovedDevice({ client, onDelete, children }: RemovedDeviceProps) {
  const isRemoved = useStatus(client) === 'refused' && client.isLinked;
  const [isReading, setIsReading] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  if (!isRemoved || isReading) return children;

  return (
    <main className="notice-screen">
      <Brand />
      <h1>This browser was removed</h1>
      <p>
        It is no longer a device of <strong>{client.username}</strong>, or the account was recovered
        or deleted. It gets no new messages and cannot send any.
      </p>
      <p>
        The chats that it already has are still here. If you do not need them, delete them. You can
        then link this browser again as a new device.
      </p>
      <div className="button-row">
        <button
          type="button"
          className="button is-danger"
          onClick={() => dialog.current?.showModal()}
        >
          Delete everything here
        </button>
        <button
          type="button"
          className="button is-quiet"
          onClick={() => {
            setIsReading(true);
          }}
        >
          Read the chats that are here
        </button>
      </div>
      <DeleteAccount client={client} dialog={dialog} onDelete={onDelete} />
    </main>
  );
}
