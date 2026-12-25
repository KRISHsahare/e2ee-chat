import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import type { ConversationSummary } from '../client/key-store.ts';
import { useAutoLock } from './auto-lock.ts';
import { type Attempt, AttemptContext } from './attempt.ts';
import { APP_NAME } from './Brand.tsx';
import { SendError } from '../client/errors.ts';
import { Chat } from './Chat.tsx';
import { forgetDraft } from './Composer.tsx';
import { Contacts } from './Contacts.tsx';
import { CopyButton } from './CopyButton.tsx';
import { Icon } from './Icon.tsx';
import { NewGroup } from './NewGroup.tsx';
import { Notices } from './Notices.tsx';
import { Security } from './Security.tsx';
import { Settings } from './Settings.tsx';
import { Sidebar } from './Sidebar.tsx';
import { Tooltip } from './Tooltip.tsx';
import { chatName, describeEvent, describeSecurityEvent } from './texts.ts';
import {
  HOME_LINK,
  SECURITY_LINK,
  isFocusLost,
  parseRoute,
  useConversations,
  useHasPassphrase,
  useRoute,
  useSettings,
} from './hooks.ts';

interface ChatScreenProps {
  client: ChatClient;
  onDeleteAccount: () => void;
  onLock: () => void;
}

export function ChatScreen({ client, onDeleteAccount, onLock }: ChatScreenProps) {
  const route = useRoute();
  const peer = route.name === 'chat' && route.peer !== client.username ? route.peer : null;
  const showsDetails = route.name === 'chat' && route.showsDetails;
  const conversations = useConversations(client);
  const unread = countUnread(conversations);
  const announcer = useRef<HTMLParagraphElement>(null);
  const announce = (text: string) => {
    if (announcer.current) announcer.current.textContent = text;
  };

  const [failure, setFailure] = useState<string | null>(null);
  const attempt = useCallback<Attempt>((task) => {
    setFailure(null);
    task.catch((error: unknown) => {
      if (error instanceof SendError) {
        setFailure(`${error.message}.`);
        return;
      }
      console.error(error);
      setFailure(
        'That could not be saved in this browser. Check that the disk is not full, then try again.',
      );
    });
  }, []);

  const hasPassphrase = useHasPassphrase(client);
  const lockAfter = useSettings(client)?.lockAfter ?? 0;
  const lock = useLatest(onLock);
  useAutoLock(hasPassphrase ? lockAfter : 0, lock);

  useEffect(
    () =>
      client.onNotice(({ event }) => {
        if (event) announce(describeSecurityEvent(event).title);
      }),
    [client],
  );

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

  // The same for the pages that a link in the sidebar opens.
  const lastRoute = useRef(route.name);
  useEffect(() => {
    const left = lastRoute.current;
    lastRoute.current = route.name;
    if (route.name === 'home' && isFocusLost()) document.getElementById(`open-${left}`)?.focus();
  }, [route.name]);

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
    if (!updated) return;
    const { event } = updated.lastMessage;
    announce(
      event
        ? describeEvent(event, client.username)
        : `New message ${updated.group ? 'in' : 'from'} ${chatName(updated)}`,
    );
  }, [client, conversations, peer]);

  // The link that had the focus disappears with a deleted chat.
  const deleted = useRef<string>(undefined);
  useEffect(() => {
    if (deleted.current === undefined || peer !== null) return;
    if (conversations?.some((conversation) => conversation.peer === deleted.current)) return;
    deleted.current = undefined;
    if (isFocusLost()) document.getElementById('conversations')?.focus();
  }, [conversations, peer]);

  const deleteChat = async (chat: string, remove: Promise<void>) => {
    const conversation = conversations?.find((other) => other.peer === chat);
    const name = conversation ? chatName(conversation) : chat;
    await remove;
    forgetDraft(chat);
    deleted.current = chat;
    const current = parseRoute(location.hash);
    if (current.name === 'chat' && current.peer === chat) location.hash = HOME_LINK;
    announce(`The chat with ${name} was deleted`);
  };

  const classes = [
    'chat',
    route.name !== 'home' && (route.name !== 'chat' || peer !== null) ? 'has-page' : '',
    showsDetails ? 'shows-details' : '',
  ];

  return (
    <AttemptContext value={attempt}>
      <Tooltip />
      <div className={classes.join(' ')}>
        <header className="visually-hidden">
          <h1>{APP_NAME}</h1>
        </header>
        <Sidebar
          client={client}
          conversations={conversations}
          openPeer={peer}
          route={route.name}
          onLock={hasPassphrase ? onLock : undefined}
        />
        {route.name === 'settings' ? (
          <Settings client={client} onDeleteAccount={onDeleteAccount} />
        ) : route.name === 'security' ? (
          <Security client={client} view={route.view} onLock={onLock} />
        ) : route.name === 'contacts' ? (
          <Contacts client={client} />
        ) : route.name === 'new-group' ? (
          <NewGroup client={client} />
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
            firstShown={route.name === 'chat' ? route.seq : undefined}
            onDelete={() => {
              attempt(deleteChat(peer, client.deleteConversation(peer)));
            }}
            onDecline={() => {
              attempt(deleteChat(peer, client.declineContact(peer)));
            }}
          />
        )}
        <p ref={announcer} className="visually-hidden" aria-live="polite" />
        <Notices client={client} openChat={route.name === 'security' ? SECURITY_LINK : peer} />
        {failure && (
          <div className="failure" role="alert">
            <p>{failure}</p>
            <button
              type="button"
              className="icon-button"
              onClick={() => {
                setFailure(null);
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

/** A function that never changes but always calls the newest one, for use in effects. */
function useLatest(callback: () => void): () => void {
  const latest = useRef(callback);
  useEffect(() => {
    latest.current = callback;
  });
  return useCallback(() => {
    latest.current();
  }, []);
}

const countUnread = (conversations: ConversationSummary[] = []) =>
  conversations.reduce((total, { unread }) => total + unread, 0);
