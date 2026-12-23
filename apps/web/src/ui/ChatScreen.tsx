import { useEffect, useRef } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import type { ConversationSummary } from '../client/key-store.ts';
import { APP_NAME } from './Brand.tsx';
import { Chat } from './Chat.tsx';
import { forgetDraft } from './Composer.tsx';
import { CopyButton } from './CopyButton.tsx';
import { Settings } from './Settings.tsx';
import { Sidebar } from './Sidebar.tsx';
import { HOME_LINK, isFocusLost, useConversations, useRoute } from './hooks.ts';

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

  // The open conversation announces its own messages.
  const known = useRef<ConversationSummary[]>(undefined);
  useEffect(() => {
    const before = known.current;
    known.current = conversations;
    if (!before) return;
    const updated = conversations?.find((conversation) => {
      const old = before.find((other) => other.peer === conversation.peer);
      return conversation.peer !== peer && conversation.unread > (old?.unread ?? 0);
    });
    if (updated) announce(`New message from ${updated.peer}`);
  }, [conversations, peer]);

  const deleteChat = async (name: string) => {
    await client.deleteConversation(name);
    forgetDraft(name);
    location.hash = HOME_LINK;
    announce(`The chat with ${name} was deleted`);
  };

  const classes = [
    'chat',
    route.name === 'settings' || peer !== null ? 'has-page' : '',
    peer !== null ? 'has-conversation' : '',
    showsDetails ? 'shows-details' : '',
  ];

  return (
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
            Enter a friend’s exact username, or give them yours: <strong>{client.username}</strong>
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
          onDelete={() => void deleteChat(peer)}
        />
      )}
      <p ref={announcer} className="visually-hidden" aria-live="polite" />
    </div>
  );
}

const countUnread = (conversations: ConversationSummary[] = []) =>
  conversations.reduce((total, { unread }) => total + unread, 0);
