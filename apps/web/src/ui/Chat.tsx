import { useRef } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Conversation } from './Conversation.tsx';
import { Details } from './Details.tsx';
import { SafetyNumber } from './SafetyNumber.tsx';
import { GroupDetails } from './GroupDetails.tsx';
import { groupIdOf } from '../client/key-store.ts';
import { useContact, useGroup, usePerson } from './hooks.ts';

interface ChatProps {
  client: ChatClient;
  peer: string;
  showsDetails: boolean;
  hasMessages: boolean;
  unreadElsewhere: number;
  firstUnread: number | undefined;
  firstShown: number | undefined;
  onDecline: () => void;
  onDelete: () => void;
}

/** A conversation and its details. Wide screens can show both, narrow ones show one. */
export function Chat({
  client,
  peer,
  showsDetails,
  hasMessages,
  unreadElsewhere,
  firstUnread,
  firstShown,
  onDecline,
  onDelete,
}: ChatProps) {
  const contact = useContact(client, peer);
  const person = usePerson(client, peer);
  const group = useGroup(client, peer);
  const isGroup = groupIdOf(peer) !== undefined;
  const name = group?.name ?? peer;
  const safetyDialog = useRef<HTMLDialogElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const showSafetyNumber = () => {
    safetyDialog.current?.showModal();
    // Not the text field, which stands so low that a phone would scroll past the explanation.
    safetyDialog.current?.querySelector('h2')?.focus();
  };

  return (
    <>
      <Conversation
        client={client}
        peer={peer}
        contact={contact}
        person={person}
        group={group}
        firstShown={firstShown}
        isShown={!showsDetails}
        unreadElsewhere={unreadElsewhere}
        firstUnread={firstUnread}
        onCompare={showSafetyNumber}
        onDecline={onDecline}
      />
      {isGroup ? (
        group && (
          <GroupDetails
            client={client}
            group={group}
            isShown={showsDetails}
            onDelete={() => deleteDialog.current?.showModal()}
          />
        )
      ) : (
        <Details
          client={client}
          peer={peer}
          contact={contact}
          person={person}
          isShown={showsDetails}
          onCompare={showSafetyNumber}
          onDelete={hasMessages ? () => deleteDialog.current?.showModal() : undefined}
        />
      )}
      {contact && (
        <SafetyNumber client={client} peer={peer} contact={contact} dialog={safetyDialog} />
      )}
      <ConfirmDialog
        dialog={deleteDialog}
        title={isGroup ? `Delete the chat ${name}?` : `Delete the chat with ${peer}?`}
        cancel="Keep the chat"
        confirm="Delete chat"
        onConfirm={onDelete}
      >
        <p>
          This deletes its messages from this browser and cannot be undone.{' '}
          {isGroup ? 'The members keep their copies.' : `${peer} keeps their copy.`}
          Messages of yours that are still waiting will not be sent.
        </p>
      </ConfirmDialog>
    </>
  );
}
