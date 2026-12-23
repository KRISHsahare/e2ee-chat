import { useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import type { ChatMessage } from '../client/key-store.ts';
import { Composer } from './Composer.tsx';
import { Message } from './Message.tsx';
import { formatDay, isSameDay } from './format.ts';
import { useMessages } from './hooks.ts';

const PAGE_SIZE = 100;
/** Messages closer together than this share one name. */
const GROUP_MS = 5 * 60_000;

export function Conversation({ client, peer }: { client: ChatClient; peer: string }) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const messages = useMessages(client, peer, limit);
  const scroller = useRef<HTMLDivElement>(null);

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
        <p>Encrypted in your browser, for {peer} only</p>
      </header>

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

      <Composer client={client} peer={peer} onSent={() => scroller.current?.scrollTo({ top: 0 })} />
    </main>
  );
}

const isOurs = ({ status }: ChatMessage) => status !== 'received' && status !== 'unreadable';

function startsGroup(previous: ChatMessage | undefined, message: ChatMessage): boolean {
  return (
    !previous ||
    isOurs(previous) !== isOurs(message) ||
    message.sentAt - previous.sentAt > GROUP_MS ||
    !isSameDay(previous.sentAt, message.sentAt)
  );
}
