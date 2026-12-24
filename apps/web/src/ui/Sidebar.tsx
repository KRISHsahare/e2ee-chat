import { useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { type ConversationSummary, isImportant } from '../client/key-store.ts';
import { Avatar } from './Avatar.tsx';
import { Brand } from './Brand.tsx';
import { isStillMuted } from './ChatOptions.tsx';
import { ConnectionStatus } from './ConnectionStatus.tsx';
import { FindUser } from './FindUser.tsx';
import { Icon } from './Icon.tsx';
import { formatRecent } from './format.ts';
import {
  CONTACTS_LINK,
  NEW_GROUP_LINK,
  type Route,
  SECURITY_LINK,
  SETTINGS_LINK,
  messageLink,
  peerLink,
  useSearch,
  useSecurityEvents,
  useSettings,
  useStatus,
} from './hooks.ts';
import { chatName, countOf, preview } from './texts.ts';

interface SidebarProps {
  client: ChatClient;
  conversations: ConversationSummary[] | undefined;
  openPeer: string | null;
  route: Route['name'];
  /** Left out without a passphrase. */
  onLock: (() => void) | undefined;
}

export function Sidebar({ client, conversations, openPeer, route, onLock }: SidebarProps) {
  const status = useStatus(client);
  // Hidden until it is known, because showing it by mistake cannot be undone.
  const showsPreviews = useSettings(client)?.showsPreviews ?? false;
  const [query, setQuery] = useState('');
  const wanted = query.trim();
  const requests =
    conversations?.filter(({ person }) => person?.relation === 'incoming' && !person.isBlocked)
      .length ?? 0;
  const alerts =
    useSecurityEvents(client)?.filter((event) => !event.isSeen && isImportant(event)).length ?? 0;
  const archived = conversations?.filter(({ isArchived }) => isArchived) ?? [];
  const list = (shown: ConversationSummary[]) => (
    <ul>
      {shown.map((conversation) => (
        <li key={conversation.peer}>
          <ConversationLink
            conversation={conversation}
            us={client.username}
            isOpen={conversation.peer === openPeer}
            showsPreview={showsPreviews}
          />
        </li>
      ))}
    </ul>
  );

  return (
    <section className="sidebar" aria-label="Chats">
      <div className="sidebar-top">
        <Brand />
        <a
          id="open-security"
          href={SECURITY_LINK}
          className="icon-button"
          title="Security"
          aria-current={route === 'security' ? 'page' : undefined}
        >
          <Icon name={alerts > 0 ? 'shieldAlert' : 'shield'} />
          <span className="visually-hidden">Security</span>
          {alerts > 0 && (
            <span className="unread">
              {alerts}
              <span className="visually-hidden"> new</span>
            </span>
          )}
        </a>
        {onLock && (
          <button type="button" className="icon-button" title="Lock" onClick={onLock}>
            <Icon name="lock" />
            <span className="visually-hidden">Lock</span>
          </button>
        )}
      </div>
      <FindUser client={client} />
      <div className="sidebar-tools">
        <label htmlFor="search" className="visually-hidden">
          Search chats and messages
        </label>
        <input
          id="search"
          type="search"
          value={query}
          onChange={({ target }) => {
            setQuery(target.value);
          }}
          placeholder="Search messages"
          autoComplete="off"
        />
        <a
          id="open-contacts"
          href={CONTACTS_LINK}
          className="icon-button"
          title="Contacts"
          aria-current={route === 'contacts' ? 'page' : undefined}
        >
          <Icon name="people" />
          <span className="visually-hidden">Contacts</span>
          {requests > 0 && (
            <span className="unread">
              {requests}
              <span className="visually-hidden"> new</span>
            </span>
          )}
        </a>
        <a
          id="open-new-group"
          href={NEW_GROUP_LINK}
          className="icon-button"
          title="New group"
          aria-current={route === 'new-group' ? 'page' : undefined}
        >
          <Icon name="group" />
          <span className="visually-hidden">New group</span>
        </a>
      </div>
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
        {conversations && wanted !== '' ? (
          <SearchResults
            client={client}
            query={wanted}
            conversations={conversations}
            showsPreviews={showsPreviews}
          />
        ) : (
          <>
            {list(conversations?.filter(({ isArchived }) => !isArchived) ?? [])}
            {archived.length > 0 && (
              <details className="archived">
                <summary>Archived ({archived.length})</summary>
                {list(archived)}
              </details>
            )}
          </>
        )}
      </nav>
      <footer className="account">
        <Avatar name={client.username} />
        <div className="account-text">
          <p className="account-name">{client.username}</p>
          <ConnectionStatus status={status} />
        </div>
        <a
          id="open-settings"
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

/** Chats whose name fits, and messages that contain the text. It never leaves this browser. */
function SearchResults({
  client,
  query,
  conversations,
  showsPreviews,
}: {
  client: ChatClient;
  query: string;
  conversations: ConversationSummary[];
  showsPreviews: boolean;
}) {
  const messages = useSearch(client, query);
  const wanted = query.toLowerCase();
  const chats = conversations.filter((conversation) =>
    [conversation.peer, chatName(conversation), conversation.person?.name ?? ''].some((name) =>
      name.toLowerCase().includes(wanted),
    ),
  );
  const names = new Map(conversations.map((one) => [one.peer, chatName(one)]));
  return (
    <>
      <p className="hint" aria-live="polite">
        {messages &&
          `${countOf(chats.length, 'chat')} and ${countOf(messages.length, 'message')} found`}
      </p>
      <ul>
        {chats.map((conversation) => (
          <li key={conversation.peer}>
            <ConversationLink
              conversation={conversation}
              us={client.username}
              isOpen={false}
              showsPreview={showsPreviews}
            />
          </li>
        ))}
        {messages?.map(({ seq, peer, text, sentAt }) => (
          <li key={seq}>
            <a href={messageLink(peer, seq)} className="conversation">
              <Avatar name={names.get(peer) ?? peer} />
              <span className="conversation-name">{names.get(peer) ?? peer}</span>
              <time dateTime={new Date(sentAt).toISOString()}>{formatRecent(sentAt)}</time>
              <span className="conversation-preview">{around(text, wanted)}</span>
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Starts shortly before the match, so that it is visible in one line. */
function around(text: string, wanted: string): string {
  const start = text.toLowerCase().indexOf(wanted) - 12;
  return start > 0 ? `…${text.slice(start)}` : text;
}

function ConversationLink({
  conversation,
  us,
  isOpen,
  showsPreview,
}: {
  conversation: ConversationSummary;
  us: string;
  isOpen: boolean;
  showsPreview: boolean;
}) {
  const { peer, unread, lastMessage, person, mutedUntil } = conversation;
  const name = chatName(conversation);
  return (
    <a
      id={`conversation-${peer}`}
      href={peerLink(peer)}
      className={unread > 0 ? 'conversation is-unread' : 'conversation'}
      aria-current={isOpen ? 'page' : undefined}
    >
      <Avatar name={name} />
      <span className="conversation-name">
        {name}
        {person?.name && <span className="display-name"> {person.name}</span>}
      </span>
      <time dateTime={new Date(lastMessage.sentAt).toISOString()}>
        {isStillMuted(mutedUntil) && (
          <>
            <Icon name="bellOff" />
            <span className="visually-hidden">Muted </span>
          </>
        )}
        {formatRecent(lastMessage.sentAt)}
      </time>
      <span className="conversation-preview">
        {person?.relation === 'incoming' && <span className="request-mark">Request: </span>}
        {showsPreview ? preview(conversation, us) : 'Text hidden'}
      </span>
      {unread > 0 && (
        <span className="unread">
          {unread}
          <span className="visually-hidden"> unread</span>
        </span>
      )}
    </a>
  );
}
