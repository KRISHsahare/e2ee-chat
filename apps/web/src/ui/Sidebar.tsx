import type { ChatClient } from '../client/chat-client.ts';
import type { ConversationSummary } from '../client/key-store.ts';
import { AccountPanel } from './AccountPanel.tsx';
import { ConnectionNotice } from './ConnectionNotice.tsx';
import { FindUser } from './FindUser.tsx';
import { formatRecent } from './format.ts';
import { peerLink, useConversations } from './hooks.ts';

interface SidebarProps {
  client: ChatClient;
  openPeer: string | null;
  onDeleteAccount: () => void;
}

export function Sidebar({ client, openPeer, onDeleteAccount }: SidebarProps) {
  const conversations = useConversations(client);

  return (
    <div className="sidebar">
      <header className="sidebar-header">
        <h1>{client.username}</h1>
        <ConnectionNotice client={client} onDeleteAccount={onDeleteAccount} />
      </header>
      <FindUser client={client} />
      <nav aria-label="Conversations" className="conversations">
        {conversations?.length === 0 && (
          <p className="hint">
            No conversations yet. Tell a friend your username: {client.username}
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
      <AccountPanel />
    </div>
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

function preview({ status, text }: ConversationSummary['lastMessage']): string {
  if (status === 'unreadable') return 'Could not decrypt';
  if (status === 'unsupported') return 'Needs a newer version of the app';
  if (status === 'received') return text;
  return status === 'failed' ? `Not sent: ${text}` : `You: ${text}`;
}
