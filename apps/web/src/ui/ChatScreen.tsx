import { FirstSteps } from './FirstSteps.tsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { type ConversationSummary, groupIdOf } from '../client/key-store.ts';
import { useAutoLock } from './auto-lock.ts';
import { type Attempt, AttemptContext } from './attempt.ts';
import { APP_NAME } from './Brand.tsx';
import { hasNewVersion, reloadPastKept } from '../offline.ts';
import { syncPushes } from '../push.ts';
import { pushKindsOf } from '../client/push-kinds.ts';
import { SendError } from '../client/errors.ts';
import { CallView } from './Call.tsx';
import { CallsContext, useCall, useCalls } from './calls.ts';
import { Chat } from './Chat.tsx';
import { isStillMuted } from './ChatOptions.tsx';
import { type Command, CommandPalette, PALETTE_KEYS, isPaletteKey } from './CommandPalette.tsx';
import { Contacts } from './Contacts.tsx';
import { CopyButton } from './CopyButton.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { NewGroup } from './NewGroup.tsx';
import { Notices } from './Notices.tsx';
import { Security } from './Security.tsx';
import { Settings } from './Settings.tsx';
import { Shortcuts } from './Shortcuts.tsx';
import { Sidebar } from './Sidebar.tsx';
import { Tooltip } from './Tooltip.tsx';
import { chatName, describeEvent, describeSecurityEvent } from './texts.ts';
import {
  BACKUP_LINK,
  CONTACTS_LINK,
  HOME_LINK,
  NEW_GROUP_LINK,
  SECURITY_EVENTS_LINK,
  SECURITY_LINK,
  SECURITY_REPORT_LINK,
  PASSPHRASE_LINK,
  PREFERENCES_LINK,
  PRIVACY_LINK,
  SETTINGS_LINK,
  isFocusLost,
  parseRoute,
  peerLink,
  useConversations,
  showSection,
  useHasPassphrase,
  usePeople,
  useRoute,
  useSettings,
  useStatus,
} from './hooks.ts';

const NARROW_KEY = 'e2ee-chat:narrow';
const RESULT_MS = 4000;
const NEW_VERSION = `There is a new version of ${APP_NAME}. This one still works.`;

const PAGES: [name: string, hint: string, icon: IconName, link: string][] = [
  ['New group', 'Invite contacts', 'group', NEW_GROUP_LINK],
  ['Contacts', 'Requests and blocked people', 'people', CONTACTS_LINK],
  ['Security', 'Warnings, logins and keys', 'shield', SECURITY_LINK],
  ['Security events', 'What happened to your keys', 'clock', SECURITY_EVENTS_LINK],
  ['Security report', 'Download', 'file', SECURITY_REPORT_LINK],
  ['Settings', 'Username and profile', 'settings', SETTINGS_LINK],
  ['Preferences', 'Theme and notifications', 'settings', PREFERENCES_LINK],
  ['Privacy', 'What others and the server learn', 'eye', PRIVACY_LINK],
];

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
  const announce = useCallback((text: string) => {
    if (announcer.current) announcer.current.textContent = text;
  }, []);

  const [failure, setFailure] = useState<string | null>(null);
  const status = useStatus(client);
  /** Asked with each new connection, because the server has restarted if its page is another one. */
  const [isOldVersion, setIsOldVersion] = useState(false);
  useEffect(() => {
    if (status !== 'online') return;
    void hasNewVersion().then((isOld) => {
      setIsOldVersion(isOld);
      if (isOld) announce(NEW_VERSION);
    });
  }, [status, announce]);
  const settings = useSettings(client);
  const pushes = settings && JSON.stringify([settings.pushSince, ...pushKindsOf(settings)]);
  useEffect(() => {
    if (status === 'online' && pushes) void syncPushes(client);
  }, [client, status, pushes]);
  /** What has worked and cannot be seen anywhere else. An object, so that the same text counts again. */
  const [result, setResult] = useState<{ text: string } | null>(null);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => {
      setResult(null);
    }, RESULT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [result]);
  const attempt = useCallback<Attempt>(
    (task, done) => {
      setFailure(null);
      setResult(null);
      const tell = () => {
        if (done === undefined) return;
        setResult({ text: done });
        announce(done);
      };
      task.then(tell).catch((error: unknown) => {
        if (error instanceof SendError) {
          setFailure(`${error.message}.`);
          return;
        }
        console.error(error);
        setFailure(
          'That could not be saved in this browser. Check that the disk is not full, then try again.',
        );
      });
    },
    [announce],
  );

  const [isNarrow, setIsNarrow] = useState(() => localStorage.getItem(NARROW_KEY) === 'yes');
  const toggleNarrow = () => {
    localStorage.setItem(NARROW_KEY, isNarrow ? 'no' : 'yes');
    setIsNarrow(!isNarrow);
  };

  // Open from the start for someone without chats. Decided once, so that it stays while they type.
  const [finding, setFinding] = useState<{ isOpen: boolean; wasAsked: boolean }>();
  if (!finding && conversations) {
    setFinding({ isOpen: conversations.length === 0, wasAsked: false });
  }

  const people = usePeople(client);
  // Kept while it is the same, because the search starts again with every change.
  const withoutChat = useMemo(
    () =>
      people?.filter(
        ({ username, relation, isBlocked }) =>
          relation === 'accepted' &&
          !isBlocked &&
          conversations?.every(({ peer: other }) => other !== username),
      ) ?? [],
    [people, conversations],
  );

  const [showsShortcuts, setShowsShortcuts] = useState(false);
  // Counted, so that the late news of closing one cannot close the next, opened in the meantime.
  const [palette, setPalette] = useState({ count: 0, isOpen: false });
  const openPalette = () => {
    setPalette(({ count }) => ({ count: count + 1, isOpen: true }));
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (!isPaletteKey(event)) return;
      event.preventDefault(); // Some browsers search the web with it.
      if (!document.querySelector('dialog[open]')) openPalette();
    };
    addEventListener('keydown', press);
    return () => {
      removeEventListener('keydown', press);
    };
  }, []);

  const hasPassphrase = useHasPassphrase(client);
  const lockAfter = useSettings(client)?.lockAfter ?? 0;
  const lock = useLatest(onLock);
  const calls = useCalls(client);
  const call = useCall(calls);
  // Somebody who talks uses the app. A call that rings must not keep it open.
  const isTalking = call !== undefined && call.phase !== 'incoming' && call.phase !== 'ended';
  useAutoLock(hasPassphrase && !isTalking ? lockAfter : 0, lock);

  useEffect(
    () =>
      client.onNotice(({ event }) => {
        if (event) announce(describeSecurityEvent(event).title);
      }),
    [client, announce],
  );

  // Timers sleep with the computer, so check the connection as soon as someone is back.
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState === 'visible') client.wake();
      else void client.saveDrafts(); // The page may be closing.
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
  }, [client, conversations, peer, announce]);

  // The link that had the focus disappears with a deleted chat.
  const deleted = useRef<string>(undefined);
  useEffect(() => {
    if (deleted.current === undefined || peer !== null) return;
    if (conversations?.some((conversation) => conversation.peer === deleted.current)) return;
    deleted.current = undefined;
    if (isFocusLost()) document.getElementById('conversations')?.focus();
  }, [conversations, peer]);

  const deleteChat = async (chat: string, remove: Promise<void>) => {
    await remove;
    deleted.current = chat;
    const current = parseRoute(location.hash);
    if (current.name === 'chat' && current.peer === chat) location.hash = HOME_LINK;
  };

  const findSomeone = () => {
    if (isNarrow) toggleNarrow();
    if (!document.querySelector('.sidebar')?.checkVisibility()) location.assign(HOME_LINK);
    setFinding({ isOpen: true, wasAsked: true });
    document.getElementById('find-user')?.focus();
  };
  const open = (link: string) => () => {
    location.hash = link;
  };
  /** Also when its address is open already. */
  const openSection = (link: string, name: string) => () => {
    location.hash = link;
    showSection(name);
  };
  const commands = (): Command[] => [
    ...(conversations ?? []).map((conversation): Command => {
      const isGroup = groupIdOf(conversation.peer) !== undefined;
      return {
        key: conversation.peer,
        name: chatName(conversation),
        hint: conversation.person?.name || (isGroup ? 'Group' : 'Chat'),
        icon: isGroup ? 'group' : 'chat',
        run: open(peerLink(conversation.peer)),
      };
    }),
    ...withoutChat.map(({ username, name }): Command => ({
      key: username,
      name: username,
      hint: name || 'Contact',
      icon: 'chat',
      run: open(peerLink(username)),
    })),
    {
      key: '#new-chat',
      name: 'New chat',
      hint: 'Find someone by username',
      icon: 'plus',
      run: findSomeone,
    },
    ...PAGES.map(([name, hint, icon, link]) => ({
      key: link,
      name,
      hint,
      icon,
      run: open(link),
    })),
    {
      key: PASSPHRASE_LINK,
      name: 'Passphrase',
      hint: 'Set, change or remove it',
      icon: 'lock',
      run: openSection(PASSPHRASE_LINK, 'passphrase'),
    },
    {
      key: BACKUP_LINK,
      name: 'Backup',
      hint: 'Make or restore one',
      icon: 'archive',
      run: openSection(BACKUP_LINK, 'backup'),
    },
    {
      key: '#shortcuts',
      name: 'Keyboard shortcuts',
      hint: 'Help',
      icon: 'command',
      run: () => {
        setShowsShortcuts(true);
      },
    },
    {
      key: '#narrow',
      name: isNarrow ? 'Show the names of the chats' : 'Hide the names of the chats',
      hint: 'Sidebar',
      icon: 'panel',
      run: toggleNarrow,
    },
    {
      key: '#lab',
      name: 'Security Lab',
      hint: 'Attack the encryption yourself',
      icon: 'shieldAlert',
      run: () => {
        location.assign('/lab.html');
      },
    },
    ...(hasPassphrase
      ? [
          {
            key: '#lock',
            name: 'Lock',
            hint: 'Ask for the passphrase',
            icon: 'lock' as const,
            run: onLock,
          },
        ]
      : []),
  ];

  const classes = [
    'chat',
    isNarrow ? 'is-narrow' : '',
    route.name !== 'home' && (route.name !== 'chat' || peer !== null) ? 'has-page' : '',
    showsDetails ? 'shows-details' : '',
  ];

  return (
    <AttemptContext value={attempt}>
      <CallsContext value={calls?.canCall ? calls : null}>
        <Tooltip />
        <div className={classes.join(' ')}>
          <header className="visually-hidden">
            <h1>{APP_NAME}</h1>
          </header>
          <Sidebar
            client={client}
            conversations={conversations}
            withoutChat={withoutChat}
            firstSteps={
              conversations && (
                <FirstSteps
                  isFolding
                  client={client}
                  hasChats={conversations.length > 0}
                  onFind={findSomeone}
                />
              )
            }
            openPeer={peer}
            route={route.name}
            onLock={hasPassphrase ? onLock : undefined}
            isNarrow={isNarrow}
            onToggleNarrow={toggleNarrow}
            onOpenPalette={() => {
              openPalette();
            }}
            isFinding={finding?.isOpen ?? false}
            wasAsked={finding?.wasAsked ?? false}
            onFind={(isOpen) => {
              setFinding({ isOpen, wasAsked: true });
            }}
          />
          {route.name === 'settings' ? (
            <Settings client={client} view={route.view} onDeleteAccount={onDeleteAccount} />
          ) : route.name === 'security' ? (
            <Security client={client} view={route.view} section={route.section} onLock={onLock} />
          ) : route.name === 'contacts' ? (
            <Contacts client={client} onFind={findSomeone} />
          ) : route.name === 'new-group' ? (
            <NewGroup
              key={route.from}
              client={client}
              onFind={findSomeone}
              {...(route.from === undefined ? {} : { from: route.from })}
            />
          ) : peer === null ? (
            <main className="empty">
              <h2>{conversations?.length === 0 ? 'Start your first chat' : 'No chat is open'}</h2>
              <p>
                Enter a friend’s exact username, or give them yours:{' '}
                <strong>{client.username}</strong>
              </p>
              <CopyButton text={client.username} label="Copy my username" />
              <FirstSteps
                client={client}
                hasChats={(conversations?.length ?? 0) > 0}
                onFind={findSomeone}
              />
              <p className="hint keys">
                <kbd>{PALETTE_KEYS}</kbd> goes to any chat, page or action.
              </p>
            </main>
          ) : (
            <Chat
              key={peer}
              client={client}
              peer={peer}
              showsDetails={showsDetails}
              hasMessages={
                conversations?.some((conversation) => conversation.peer === peer) ?? false
              }
              unreadElsewhere={countUnread(conversations?.filter((other) => other.peer !== peer))}
              firstUnread={firstUnread(conversations?.find((other) => other.peer === peer))}
              firstShown={route.name === 'chat' ? route.seq : undefined}
              onDelete={() => {
                const name = conversations?.find((other) => other.peer === peer);
                attempt(
                  deleteChat(peer, client.deleteConversation(peer)),
                  `The chat with ${name ? chatName(name) : peer} was deleted`,
                );
              }}
              onDecline={() => {
                attempt(
                  deleteChat(peer, client.declineContact(peer)),
                  `The request from ${peer} was declined`,
                );
              }}
            />
          )}
          {palette.isOpen && (
            <CommandPalette
              key={palette.count}
              commands={commands()}
              onClose={() => {
                setPalette((now) =>
                  now.count === palette.count ? { ...now, isOpen: false } : now,
                );
              }}
            />
          )}
          {showsShortcuts && (
            <Shortcuts
              onClose={() => {
                setShowsShortcuts(false);
              }}
            />
          )}
          <p ref={announcer} className="visually-hidden" aria-live="polite" />
          <Notices client={client} openChat={route.name === 'security' ? SECURITY_LINK : peer} />
          {status === 'outdated' && (
            <div className="failure" role="alert">
              <p>
                There is a new version of the app. Reload to send and receive again. Waiting
                messages are kept. So is unsent text, except where messages disappear.
              </p>
              <button
                type="button"
                className="button"
                onClick={() => {
                  void client.saveDrafts().then(reloadPastKept);
                }}
              >
                Reload
              </button>
            </div>
          )}
          {isOldVersion && status === 'online' && !call && !failure && (
            <section className="failure is-offer" aria-label="New version">
              <p>{NEW_VERSION}</p>
              <button
                type="button"
                className="button"
                onClick={() => {
                  void client.saveDrafts().then(() => {
                    location.reload();
                  });
                }}
              >
                Reload
              </button>
              <button
                type="button"
                className="button is-quiet"
                onClick={() => {
                  setIsOldVersion(false);
                }}
              >
                Later
              </button>
            </section>
          )}
          {/* Screen readers hear it from the paragraph above. */}
          {result && (
            <p className="result" aria-hidden>
              <Icon name="check" />
              {result.text}
            </p>
          )}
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
          {calls && call && (
            <CallView
              key={call.id}
              client={client}
              calls={calls}
              call={call}
              isSilent={isStillMuted(
                conversations?.find((other) => other.peer === call.peer)?.mutedUntil,
              )}
            />
          )}
        </div>
      </CallsContext>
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

const firstUnread = (conversation: ConversationSummary | undefined) =>
  conversation && conversation.unread > 0 ? conversation.firstUnread : undefined;
