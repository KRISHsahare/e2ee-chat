import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import type { ConversationSummary } from '../client/key-store.ts';
import { type Attempt, AttemptContext } from './attempt.ts';
import { APP_NAME } from './Brand.tsx';
import { Chat } from './Chat.tsx';
import { forgetDraft } from './Composer.tsx';
import { CopyButton } from './CopyButton.tsx';
import { Icon } from './Icon.tsx';
import { Settings } from './Settings.tsx';
import { Sidebar } from './Sidebar.tsx';
import { HOME_LINK, isFocusLost, parseRoute, useConversations, useRoute } from './hooks.ts';

interface ChatScreenProps {
  client: ChatClient;
  onDeleteAccount: () => void;
}

export function ChatScreen({ client, onDeleteAccount }: ChatScreenProps) {
  const route = useRoute();
  const peer = route.name === 'chat' && route.peer !== client.username ? route.peer : null;
  const showsDetails = route.name === 'chat' && route.showsDetails;
  const conversations = useConversations(client);
  const unread = countUnread(conversations);
  const announcer = useRef<HTMLParagraphElement>(null);
  const announce = (text: string) => {
    if (announcer.current) announcer.current.textContent = text;
  };

  const [hasFailed, setHasFailed] = useState(false);
  const attempt = useCallback<Attempt>((task) => {
    setHasFailed(false);
    task.catch((error: unknown) => {
      console.error(error);
      setHasFailed(true);
    });
  }, []);

  // Timers sleep with the computer, so check the connection as soon as someone is back.
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState === 'visible') client.wake();
    };
    addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [client]);

  // Back in the list, continue where the keyboard was before the conversation was opened.
  useEffect(() => {
    if (peer === null) return;
    return () => {
      if (isFocusLost()) document.getElementById(`conversation-${peer}`)?.focus();
    };
  }, [peer]);

  // Without names, because others can see the title of a tab.
  useEffect(() => {
    document.title = unread > 0 ? `(${String(unread)}) ${APP_NAME}` : APP_NAME;
    return () => {
      document.title = APP_NAME;
    };
  }, [unread]);

  // The open conversation announces its own messages, unless the details cover it.
  const known = useRef<ConversationSummary[]>(undefined);
  useEffect(() => {
    const before = known.current;
    known.current = conversations;
    if (!before) return;
    const updated = conversations?.find((conversation) => {
      const old = before.find((other) => other.peer === conversation.peer);
      if (conversation.unread <= (old?.unread ?? 0)) return false;
      const isVisible = document.querySelector('.conversation-view')?.checkVisibility() ?? false;
      return conversation.peer !== peer || !isVisible;
    });
    if (updated) announce(`New message from ${updated.peer}`);
  }, [conversations, peer]);

  // The link that had the focus disappears with a deleted chat.
  const deleted = useRef<string>(undefined);
  useEffect(() => {
    if (deleted.current === undefined || peer !== null) return;
    if (conversations?.some((conversation) => conversation.peer === deleted.current)) return;
    deleted.current = undefined;
    if (isFocusLost()) document.getElementById('conversations')?.focus();
  }, [conversations, peer]);

  const deleteChat = async (name: string) => {
    await client.deleteConversation(name);
    forgetDraft(name);
    deleted.current = name;
    const current = parseRoute(location.hash);
    if (current.name === 'chat' && current.peer === name) location.hash = HOME_LINK;
    announce(`The chat with ${name} was deleted`);
  };

  const classes = [
    'chat',
    route.name === 'settings' || peer !== null ? 'has-page' : '',
    showsDetails ? 'shows-details' : '',
  ];

  return (
    <AttemptContext value={attempt}>
      <div className={classes.join(' ')}>
        <header className="visually-hidden">
          <h1>{APP_NAME}</h1>
        </header>
        <Sidebar client={client} conversations={conversations} openPeer={peer} route={route.name} />
        {route.name === 'settings' ? (
          <Settings client={client} onDeleteAccount={onDeleteAccount} />
        ) : peer === null ? (
          <main className="empty">
            <h2>{conversations?.length === 0 ? 'Start your first chat' : 'No chat is open'}</h2>
            <p>
              Enter a friend’s exact username, or give them yours:{' '}
              <strong>{client.username}</strong>
            </p>
            <CopyButton text={client.username} label="Copy my username" />
          </main>
        ) : (
          <Chat
            key={peer}
            client={client}
            peer={peer}
            showsDetails={showsDetails}
            hasMessages={conversations?.some((conversation) => conversation.peer === peer) ?? false}
            unreadElsewhere={countUnread(conversations?.filter((other) => other.peer !== peer))}
            onDelete={() => {
              attempt(deleteChat(peer));
            }}
          />
        )}
        <p ref={announcer} className="visually-hidden" aria-live="polite" />
        {hasFailed && (
          <div className="failure" role="alert">
            <p>That could not be saved in this browser. Free some space and try again.</p>
            <button
              type="button"
              className="icon-button"
              onClick={() => {
                setHasFailed(false);
              }}
            >
              <Icon name="close" />
              <span className="visually-hidden">Dismiss</span>
            </button>
          </div>
        )}
      </div>
    </AttemptContext>
  );
}

const countUnread = (conversations: ConversationSummary[] = []) =>
  conversations.reduce((total, { unread }) => total + unread, 0);
