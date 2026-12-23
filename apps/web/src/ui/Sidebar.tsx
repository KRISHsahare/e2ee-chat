import type { ChatClient } from '../client/chat-client.ts';
import type { ConversationSummary } from '../client/key-store.ts';
import { Avatar } from './Avatar.tsx';
import { Brand } from './Brand.tsx';
import { ConnectionStatus } from './ConnectionStatus.tsx';
import { FindUser } from './FindUser.tsx';
import { Icon } from './Icon.tsx';
import { formatRecent } from './format.ts';
import { type Route, SETTINGS_LINK, peerLink, useStatus } from './hooks.ts';

interface SidebarProps {
  client: ChatClient;
  conversations: ConversationSummary[] | undefined;
  openPeer: string | null;
  route: Route['name'];
}

export function Sidebar({ client, conversations, openPeer, route }: SidebarProps) {
  const status = useStatus(client);

  return (
    <section className="sidebar" aria-label="Chats">
      <Brand />
      <FindUser client={client} />
      <nav id="conversations" aria-label="Conversations" className="conversations" tabIndex={-1}>
        {status === 'refused' && (
          <p className="warning">
            The server does not know this account, so you can only read what is stored here. To use
            the app again, <a href={SETTINGS_LINK}>delete the account in the settings</a> and create
            a new one.
          </p>
        )}
        {!conversations && (
          <div className="skeleton" aria-hidden>
            <span />
            <span />
            <span />
          </div>
        )}
        {conversations?.length === 0 && (
          <p className="hint">
            No chats yet. Friends can find you as <strong>{client.username}</strong>.
          </p>
        )}
        <ul>
          {conversations?.map((conversation) => (
            <li key={conversation.peer}>
              <ConversationLink
                conversation={conversation}
                isOpen={conversation.peer === openPeer}
              />
            </li>
          ))}
        </ul>
      </nav>
      <footer className="account">
        <Avatar name={client.username} />
        <div className="account-text">
          <p className="account-name">{client.username}</p>
          <ConnectionStatus status={status} />
        </div>
        <a
          href={SETTINGS_LINK}
          className="icon-button"
          aria-current={route === 'settings' ? 'page' : undefined}
        >
          <Icon name="settings" />
          <span className="visually-hidden">Settings</span>
        </a>
      </footer>
    </section>
  );
}

function ConversationLink({
  conversation: { peer, unread, lastMessage },
  isOpen,
}: {
  conversation: ConversationSummary;
  isOpen: boolean;
}) {
  return (
    <a
      id={`conversation-${peer}`}
      href={peerLink(peer)}
      className={unread > 0 ? 'conversation is-unread' : 'conversation'}
      aria-current={isOpen ? 'page' : undefined}
    >
      <Avatar name={peer} />
      <span className="conversation-name">{peer}</span>
      <time dateTime={new Date(lastMessage.sentAt).toISOString()}>
        {formatRecent(lastMessage.sentAt)}
      </time>
      <span className="conversation-preview">{preview(lastMessage)}</span>
      {unread > 0 && (
        <span className="unread">
          {unread}
          <span className="visually-hidden"> unread</span>
        </span>
      )}
    </a>
  );
}

function preview({ status, text, problem }: ConversationSummary['lastMessage']): string {
  if (status === 'unreadable') {
    return problem === 'identity_changed' ? 'Blocked, the keys changed' : 'Could not decrypt';
  }
  if (status === 'unsupported') return 'Needs a newer version of the app';
  if (status === 'received') return text;
  return status === 'failed' ? `Not sent: ${text}` : `You: ${text}`;
}
