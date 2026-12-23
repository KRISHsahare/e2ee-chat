import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatClient, ContactInfo } from '../client/chat-client.ts';
import { type ChatMessage, isIncoming } from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { Avatar } from './Avatar.tsx';
import { Composer } from './Composer.tsx';
import { STATUS_TEXT } from './ConnectionStatus.tsx';
import { Icon } from './Icon.tsx';
import { KeyChangeWarning } from './KeyChangeWarning.tsx';
import { Message } from './Message.tsx';
import { formatDay, isSameDay } from './format.ts';
import {
  HOME_LINK,
  detailsLink,
  peerLink,
  useFocusIfLost,
  useMessages,
  useStatus,
} from './hooks.ts';

const PAGE_SIZE = 100;
/** Messages closer together than this belong to one group. */
const GROUP_MS = 5 * 60_000;

interface ConversationProps {
  client: ChatClient;
  peer: string;
  contact: ContactInfo | undefined;
  /** False while the details are open. Wide screens show both. */
  isShown: boolean;
  unreadElsewhere: number;
  onCompare: () => void;
}

export function Conversation({
  client,
  peer,
  contact,
  isShown,
  unreadElsewhere,
  onCompare,
}: ConversationProps) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const messages = useMessages(client, peer, limit);
  const status = useStatus(client);
  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusIfLost(heading, isShown);

  // Seen only when it is really visible, which it is not behind the details on a phone.
  useEffect(() => {
    const markRead = () => {
      const isVisible = document.visibilityState === 'visible';
      if (isVisible && scroller.current?.checkVisibility()) void client.markRead(peer);
    };
    markRead();
    document.addEventListener('visibilitychange', markRead);
    return () => {
      document.removeEventListener('visibilitychange', markRead);
    };
  }, [client, peer, messages, isShown]);

  const attempt = useAttempt();
  const scrollToNewest = () => scroller.current?.scrollTo({ top: 0 });
  const sendAgain = useCallback(
    (seq: number) => {
      scroller.current?.focus(); // The button is about to disappear.
      attempt(client.sendAgain(peer, seq).then(() => scroller.current?.scrollTo({ top: 0 })));
    },
    [attempt, client, peer],
  );

  return (
    <main className="conversation-view">
      <header className="conversation-header">
        <a href={HOME_LINK} className="icon-button back">
          <Icon name="back" />
          <span className="visually-hidden">Back to the chats</span>
          {unreadElsewhere > 0 && (
            <span className="unread">
              {unreadElsewhere}
              <span className="visually-hidden"> unread in other chats</span>
            </span>
          )}
        </a>
        <Avatar name={peer} />
        <div className="conversation-title">
          <h2 ref={heading} tabIndex={-1}>
            {peer}
          </h2>
          {!contact?.hasNewKeys && <p>{describeProtection(peer, contact)}</p>}
        </div>
        {contact && (
          <button
            type="button"
            className={contact.isVerified ? 'safety-button is-verified' : 'safety-button'}
            onClick={onCompare}
          >
            <Icon
              name={
                contact.hasNewKeys ? 'shieldAlert' : contact.isVerified ? 'shieldCheck' : 'shield'
              }
            />
            <span>{contact.isVerified ? 'Verified' : 'Check safety number'}</span>
          </button>
        )}
        <a
          href={isShown ? detailsLink(peer) : peerLink(peer)}
          className="icon-button"
          aria-expanded={!isShown}
        >
          <Icon name="details" />
          <span className="visually-hidden">Details</span>
        </a>
      </header>

      {/* Wide screens show the connection beside the conversation. */}
      <div className="connection-pill" aria-live="polite">
        {status !== 'online' && <p>{STATUS_TEXT[status]}</p>}
      </div>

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
          {!messages && <p className="loading">Loading messages</p>}
          {messages?.length === limit && (
            <button
              type="button"
              className="button is-quiet earlier"
              onClick={() => {
                setLimit(limit + PAGE_SIZE);
              }}
            >
              Show earlier messages
            </button>
          )}
          {messages?.length === 0 && (
            <div className="no-messages">
              <Avatar name={peer} isLarge />
              <p>No messages with {peer} yet. Write the first one below.</p>
            </div>
          )}
          {messages?.map((message, index) => {
            const previous = messages[index - 1];
            return (
              <div key={message.seq} className="entry">
                {(!previous || !isSameDay(previous.sentAt, message.sentAt)) && (
                  <h3 className="day">{formatDay(message.sentAt)}</h3>
                )}
                <Message
                  message={message}
                  startsGroup={startsGroup(previous, message)}
                  onSendAgain={contact?.hasNewKeys ? undefined : sendAgain}
                />
              </div>
            );
          })}
        </div>
      </div>

      {contact?.hasNewKeys ? (
        <KeyChangeWarning client={client} peer={peer} onCompare={onCompare} />
      ) : (
        <Composer client={client} peer={peer} onSent={scrollToNewest} />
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
