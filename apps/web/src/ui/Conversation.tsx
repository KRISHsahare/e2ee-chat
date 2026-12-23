import { useEffect, useRef, useState } from 'react';
import type { ChatClient, ContactInfo } from '../client/chat-client.ts';
import { type ChatMessage, isIncoming } from '../client/key-store.ts';
import { Composer } from './Composer.tsx';
import { KeyChangeWarning } from './KeyChangeWarning.tsx';
import { Message } from './Message.tsx';
import { SafetyNumber } from './SafetyNumber.tsx';
import { formatDay, isSameDay } from './format.ts';
import { useContact, useMessages } from './hooks.ts';

const PAGE_SIZE = 100;
/** Messages closer together than this share one name. */
const GROUP_MS = 5 * 60_000;

export function Conversation({ client, peer }: { client: ChatClient; peer: string }) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const messages = useMessages(client, peer, limit);
  const contact = useContact(client, peer);
  const scroller = useRef<HTMLDivElement>(null);
  const safetyDialog = useRef<HTMLDialogElement>(null);
  const showSafetyNumber = () => safetyDialog.current?.showModal();

  // Seen only when the page is really visible.
  useEffect(() => {
    const markRead = () => {
      if (document.visibilityState === 'visible') void client.markRead(peer);
    };
    markRead();
    document.addEventListener('visibilitychange', markRead);
    return () => {
      document.removeEventListener('visibilitychange', markRead);
    };
  }, [client, peer, messages]);

  return (
    <main className="conversation-view">
      <header className="conversation-header">
        <a
          href="#/"
          className="back"
          onClick={() => {
            // Continue where the keyboard was before this conversation was opened.
            setTimeout(() => document.getElementById(`conversation-${peer}`)?.focus());
          }}
        >
          Back
        </a>
        <h2>{peer}</h2>
        {!contact?.hasNewKeys && <p>{describeProtection(peer, contact)}</p>}
        {contact && (
          <button type="button" className="text-button" onClick={showSafetyNumber}>
            {contact.isVerified ? 'Verified' : 'Check safety number'}
          </button>
        )}
      </header>

      {contact && contact.missingMessages > 0 && (
        <p className="warning missing" role="status">
          <strong>
            {contact.missingMessages === 1
              ? `1 message from ${peer} is missing.`
              : `${String(contact.missingMessages)} messages from ${peer} are missing.`}
          </strong>{' '}
          Later ones arrived without it, or it could not be read. The server may be holding messages
          back. Ask {peer} what you missed. It may also have been only a delivery confirmation.
        </p>
      )}

      {/* The scroll area is reversed in CSS, so it starts at the newest message and stays there. */}
      <div
        ref={scroller}
        className="scroller"
        role="log"
        aria-label={`Messages with ${peer}`}
        aria-relevant="additions"
        tabIndex={0}
      >
        <div className="transcript">
          {messages?.length === limit && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setLimit(limit + PAGE_SIZE);
              }}
            >
              Show earlier messages
            </button>
          )}
          {messages?.length === 0 && (
            <p className="hint">No messages yet. Write the first one below.</p>
          )}
          {messages?.map((message, index) => {
            const previous = messages[index - 1];
            return (
              <div key={message.seq}>
                {(!previous || !isSameDay(previous.sentAt, message.sentAt)) && (
                  <h3 className="day">{formatDay(message.sentAt)}</h3>
                )}
                <Message message={message} startsGroup={startsGroup(previous, message)} />
              </div>
            );
          })}
        </div>
      </div>

      {contact?.hasNewKeys ? (
        <KeyChangeWarning client={client} peer={peer} onCompare={showSafetyNumber} />
      ) : (
        <Composer
          client={client}
          peer={peer}
          onSent={() => scroller.current?.scrollTo({ top: 0 })}
        />
      )}
      {contact && (
        <SafetyNumber client={client} peer={peer} contact={contact} dialog={safetyDialog} />
      )}
    </main>
  );
}

/** Claims no more than the app has checked. */
function describeProtection(peer: string, contact: ContactInfo | undefined): string {
  if (!contact) return 'Encrypted in your browser';
  return contact.isVerified
    ? `Encrypted for ${peer} only`
    : `Encrypted, but you have not checked that the keys are ${peer}’s`;
}

function startsGroup(previous: ChatMessage | undefined, message: ChatMessage): boolean {
  return (
    !previous ||
    isIncoming(previous) !== isIncoming(message) ||
    message.sentAt - previous.sentAt > GROUP_MS ||
    !isSameDay(previous.sentAt, message.sentAt)
  );
}
