import { type ReactNode, useMemo, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import {
  type ConversationSummary,
  type Person,
  groupIdOf,
  isImportant,
} from '../client/key-store.ts';
import { Avatar } from './Avatar.tsx';
import { Brand } from './Brand.tsx';
import { isStillMuted } from './ChatOptions.tsx';
import { ConnectionStatus } from './ConnectionStatus.tsx';
import { PALETTE_KEYS } from './CommandPalette.tsx';
import { FindUser } from './FindUser.tsx';
import { Icon } from './Icon.tsx';
import { Loading } from './Loading.tsx';
import { formatRecent } from './format.ts';
import {
  CONTACTS_LINK,
  NEW_GROUP_LINK,
  type Route,
  SECURITY_LINK,
  SETTINGS_LINK,
  messageLink,
  peerLink,
  useIsTyping,
  useSearch,
  useSecurityEvents,
  useSettings,
  useStatus,
} from './hooks.ts';
import { chatName, countOf, describeRules, excerpt, preview } from './texts.ts';

interface SidebarProps {
  client: ChatClient;
  conversations: ConversationSummary[] | undefined;
  /** Contacts whose chat was deleted. The search still finds them. */
  withoutChat: Person[];
  /** Below the chats on phones, where the page beside them is not shown. */
  firstSteps: ReactNode;
  openPeer: string | null;
  route: Route['name'];
  /** Left out without a passphrase. */
  onLock: (() => void) | undefined;
  /** Shows only pictures. Phones ignore it. */
  isNarrow: boolean;
  onToggleNarrow: () => void;
  onOpenPalette: () => void;
  /** Whether the form for a new chat is open, and whether someone asked for it. */
  isFinding: boolean;
  wasAsked: boolean;
  onFind: (isFinding: boolean) => void;
}

export function Sidebar({
  client,
  conversations,
  withoutChat,
  firstSteps,
  openPeer,
  route,
  onLock,
  isNarrow,
  onToggleNarrow,
  onOpenPalette,
  isFinding,
  wasAsked,
  onFind,
}: SidebarProps) {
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
            client={client}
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
        <button
          type="button"
          className="icon-button"
          aria-haspopup="dialog"
          onClick={onOpenPalette}
        >
          <Icon name="command" />
          <span className="visually-hidden">Go to ({PALETTE_KEYS})</span>
        </button>
        <nav aria-label="Pages">
          <a
            id="open-contacts"
            href={CONTACTS_LINK}
            className="icon-button"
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
            id="open-security"
            href={SECURITY_LINK}
            className="icon-button"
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
        </nav>
        <button
          type="button"
          className="icon-button narrow-button"
          aria-expanded={!isNarrow}
          onClick={onToggleNarrow}
        >
          <Icon name="panel" />
          <span className="visually-hidden">{isNarrow ? 'Show' : 'Hide'} the names</span>
        </button>
      </div>
      <div className="sidebar-tools">
        <div className="search-field">
          <Icon name="search" />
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
            placeholder="Search"
            autoComplete="off"
          />
        </div>
        <button
          type="button"
          className="icon-button"
          aria-expanded={isFinding}
          aria-controls="new-chat"
          onClick={() => {
            onFind(!isFinding);
          }}
        >
          <Icon name="plus" />
          <span className="visually-hidden">New chat or group</span>
        </button>
      </div>
      <div id="new-chat" className="new-chat" hidden={!isFinding}>
        {isFinding && (
          <FindUser
            client={client}
            hasFocus={wasAsked}
            onFound={() => {
              onFind(false);
            }}
          />
        )}
        <a
          id="open-new-group"
          href={NEW_GROUP_LINK}
          className="action"
          aria-current={route === 'new-group' ? 'page' : undefined}
        >
          <Icon name="group" />
          New group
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
        {!conversations && <Loading label="Loading chats" />}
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
            withoutChat={withoutChat}
            showsPreviews={showsPreviews}
            onClear={() => {
              setQuery('');
              document.getElementById('search')?.focus();
            }}
            onFind={() => {
              setQuery('');
              onFind(true);
            }}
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
            {firstSteps}
          </>
        )}
      </nav>
      <footer className="account">
        <Avatar name={client.username} />
        <div className="account-text">
          <p className="account-name">{client.username}</p>
          <ConnectionStatus status={status} />
        </div>
        {onLock && (
          <button type="button" className="icon-button" onClick={onLock}>
            <Icon name="lock" />
            <span className="visually-hidden">Lock</span>
          </button>
        )}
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

/** Chats whose name fits, and messages that contain the text or fit its rules. It stays in this browser. */
function SearchResults({
  client,
  query,
  conversations,
  withoutChat,
  showsPreviews,
  onClear,
  onFind,
}: {
  client: ChatClient;
  query: string;
  conversations: ConversationSummary[];
  withoutChat: Person[];
  showsPreviews: boolean;
  onClear: () => void;
  onFind: () => void;
}) {
  // Also members of groups who are not contacts.
  const people = useMemo(() => {
    const members = conversations.flatMap(({ group }) => group?.members ?? []);
    const known = [...conversations.flatMap(({ person }) => person ?? []), ...withoutChat];
    return [
      ...new Map([
        ...members.map(({ username }) => [username, { username, name: '' }] as const),
        ...known.map(({ username, name }) => [username, { username, name }] as const),
      ]).values(),
    ];
  }, [conversations, withoutChat]);
  const { messages, rules } = useSearch(client, query, people) ?? {};
  const wanted = query.toLowerCase();
  const chats = conversations.filter((conversation) =>
    [conversation.peer, chatName(conversation), conversation.person?.name ?? ''].some((name) =>
      name.toLowerCase().includes(wanted),
    ),
  );
  const others = withoutChat.filter(({ username, name }) =>
    [username, name].some((one) => one.toLowerCase().includes(wanted)),
  );
  const isEmpty = messages !== undefined && chats.length + others.length + messages.length === 0;
  const names = new Map(conversations.map((one) => [one.peer, chatName(one)]));
  return (
    <>
      <p className="hint" aria-live="polite">
        {messages &&
          (isEmpty
            ? `Nothing here ${rules ? 'fits' : 'contains'} “${query}”. Only what is stored in this browser is searched.`
            : `${countOf(chats.length + others.length, 'chat')} and ${countOf(messages.length, 'message')} found`)}
        {rules && (
          <span className="search-rules">
            Understood as: {describeRules(rules, client.username)}
          </span>
        )}
      </p>
      {isEmpty && !rules && (
        <p className="hint">
          You can also search for people, kinds and times: “photos from anna last week”
        </p>
      )}
      {isEmpty && (
        <div className="button-row">
          <button type="button" className="button is-quiet" onClick={onClear}>
            Clear the search
          </button>
          <button type="button" className="button is-quiet" onClick={onFind}>
            Find someone new
          </button>
        </div>
      )}
      <ul>
        {chats.map((conversation) => (
          <li key={conversation.peer}>
            <ConversationLink
              conversation={conversation}
              client={client}
              isOpen={false}
              showsPreview={showsPreviews}
            />
          </li>
        ))}
        {others.map(({ username }) => (
          <li key={username}>
            <a href={peerLink(username)} className="conversation">
              <Avatar name={username} />
              <span className="conversation-name">{username}</span>
              <span className="conversation-preview">Contact, no messages</span>
            </a>
          </li>
        ))}
        {messages?.map((message) => {
          const { seq, peer, sentAt, file } = message;
          const shown = file ? `${excerpt(message)} · ${file.name}` : message.text;
          return (
            <li key={seq}>
              <a href={messageLink(peer, seq)} className="conversation">
                <Avatar name={names.get(peer) ?? peer} isGroup={groupIdOf(peer) !== undefined} />
                <span className="conversation-name">{names.get(peer) ?? peer}</span>
                <time dateTime={new Date(sentAt).toISOString()}>{formatRecent(sentAt)}</time>
                <span className="conversation-preview">
                  <Match text={around(shown, wanted)} wanted={wanted} />
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Marks the words that were searched for. */
function Match({ text, wanted }: { text: string; wanted: string }) {
  const start = text.toLowerCase().indexOf(wanted);
  if (start < 0) return text;
  const end = start + wanted.length;
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end)}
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
  client,
  isOpen,
  showsPreview,
}: {
  conversation: ConversationSummary;
  client: ChatClient;
  isOpen: boolean;
  showsPreview: boolean;
}) {
  const { peer, unread, lastMessage, person, mutedUntil } = conversation;
  const name = chatName(conversation);
  const isTyping = useIsTyping(client, peer);
  return (
    <a
      id={`conversation-${peer}`}
      href={peerLink(peer)}
      className={unread > 0 ? 'conversation is-unread' : 'conversation'}
      aria-current={isOpen ? 'page' : undefined}
    >
      <Avatar name={name} isGroup={groupIdOf(peer) !== undefined} />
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
        {isTyping ? (
          <em>is writing</em>
        ) : showsPreview ? (
          preview(conversation, client.username)
        ) : (
          'Text hidden'
        )}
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
