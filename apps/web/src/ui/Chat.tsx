import { useRef } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Conversation } from './Conversation.tsx';
import { Details } from './Details.tsx';
import { SafetyNumber } from './SafetyNumber.tsx';
import { useContact } from './hooks.ts';

interface ChatProps {
  client: ChatClient;
  peer: string;
  showsDetails: boolean;
  hasMessages: boolean;
  unreadElsewhere: number;
  onDelete: () => void;
}

/** A conversation and its details. Wide screens can show both, narrow ones show one. */
export function Chat({
  client,
  peer,
  showsDetails,
  hasMessages,
  unreadElsewhere,
  onDelete,
}: ChatProps) {
  const contact = useContact(client, peer);
  const safetyDialog = useRef<HTMLDialogElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const showSafetyNumber = () => safetyDialog.current?.showModal();

  return (
    <>
      <Conversation
        client={client}
        peer={peer}
        contact={contact}
        isShown={!showsDetails}
        unreadElsewhere={unreadElsewhere}
        onCompare={showSafetyNumber}
      />
      <Details
        client={client}
        peer={peer}
        contact={contact}
        isShown={showsDetails}
        onCompare={showSafetyNumber}
        onDelete={hasMessages ? () => deleteDialog.current?.showModal() : undefined}
      />
      {contact && (
        <SafetyNumber client={client} peer={peer} contact={contact} dialog={safetyDialog} />
      )}
      <ConfirmDialog
        dialog={deleteDialog}
        title={`Delete the chat with ${peer}?`}
        cancel="Keep the chat"
        confirm="Delete chat"
        onConfirm={onDelete}
      >
        <p>
          This deletes its messages from this browser and cannot be undone. {peer} keeps their copy.
          Messages of yours that are still waiting will not be sent.
        </p>
      </ConfirmDialog>
    </>
  );
}
