import { type RefObject, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ChatClient, ContactInfo } from '../client/chat-client.ts';
import {
  type ChatMessage,
  type GroupInfo,
  type Person,
  groupIdOf,
  isIncoming,
} from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { Avatar } from './Avatar.tsx';
import { BlockedBar, GroupBar, RequestBar } from './ChatBar.tsx';
import { Composer } from './Composer.tsx';
import { CallsContext } from './calls.ts';
import { STATUS_TEXT } from './ConnectionStatus.tsx';
import { Icon } from './Icon.tsx';
import { KeyChangeWarning } from './KeyChangeWarning.tsx';
import { Loading } from './Loading.tsx';
import { Message } from './Message.tsx';
import { MessageActions } from './MessageActions.tsx';
import { formatDay, isSameDay } from './format.ts';
import { useArrival, useVerifiedFade } from './motion.ts';
import { TimerButton } from './Timer.tsx';
import { countOf, describeEvent, excerpt } from './texts.ts';
import {
  HOME_LINK,
  detailsLink,
  peerLink,
  useFocusIfLost,
  useIsOnline,
  useIsTyping,
  useKeptPlace,
  useMessages,
  usePinned,
  useIsRefused,
  useStatus,
} from './hooks.ts';

const PAGE_SIZE = 100;
/** The client decides how often it really asks. */
const ASK_ONLINE_MS = 10_000;
/** Messages closer together than this belong to one group. */
const GROUP_MS = 5 * 60_000;
/** How many pixels above the newest message the way back is offered. */
const AWAY = 400;

interface ConversationProps {
  client: ChatClient;
  peer: string;
  contact: ContactInfo | undefined;
  person: Person | undefined;
  /** For groups, once it is loaded. */
  group: GroupInfo | undefined;
  /** The message to show first. */
  firstShown: number | undefined;
  /** False while the details are open. Wide screens show both. */
  isShown: boolean;
  unreadElsewhere: number;
  /** The oldest message that nobody has read yet. */
  firstUnread: number | undefined;
  onCompare: () => void;
  onDecline: () => void;
}

export function Conversation({
  client,
  peer,
  contact,
  person,
  group,
  firstShown,
  isShown,
  unreadElsewhere,
  firstUnread,
  onCompare,
  onDecline,
}: ConversationProps) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const messages = useMessages(client, peer, limit);
  const pinned = usePinned(client, peer);
  const isTyping = useIsTyping(client, peer);
  const isOnline = useIsOnline(client, peer);
  const status = useStatus(client);
  const isRefused = useIsRefused(client, peer);
  /** The messages that are answered, edited, or have their actions open. */
  const [replyTo, setReplyTo] = useState<number>();
  const [editing, setEditing] = useState<number>();
  const [selected, setSelected] = useState<number>();
  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusIfLost(heading, isShown);
  useKeptPlace(scroller, isShown);
  const safetyButton = useRef<HTMLButtonElement>(null);
  useVerifiedFade(safetyButton, peer, contact?.isVerified);
  const newest = messages?.at(-1);
  // As it was when the chat was opened. Reading the messages must not remove the line at once.
  const [newFrom] = useState(firstUnread);
  const [isAway, setIsAway] = useState(false);
  useArrival(
    newest && {
      seq: newest.seq,
      isFirstFromThem: isIncoming(newest) && startsGroup(messages?.at(-2), newest),
    },
    messages !== undefined,
    scroller,
  );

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

  useEffect(() => {
    if (groupIdOf(peer) !== undefined) return;
    const ask = () => {
      // It only informs, so failing is not worth a word.
      if (document.visibilityState === 'visible')
        void client.askOnline(peer).catch(() => undefined);
    };
    ask();
    const timer = setInterval(ask, ASK_ONLINE_MS);
    return () => {
      clearInterval(timer);
    };
  }, [client, peer]);

  const attempt = useAttempt();
  const openFile = useCallback((seq: number) => client.openFile(seq), [client]);
  const scrollToNewest = () => scroller.current?.scrollTo({ top: 0 });
  const sendAgain = useCallback(
    (seq: number) => {
      scroller.current?.focus(); // The button is about to disappear.
      attempt(client.sendAgain(peer, seq).then(() => scroller.current?.scrollTo({ top: 0 })));
    },
    [attempt, client, peer],
  );

  const goTo = useGoTo(client, peer, messages, firstShown, setLimit);
  const react = useCallback(
    (seq: number, emoji: string | null) => {
      attempt(client.react(peer, seq, emoji));
    },
    [attempt, client, peer],
  );
  const reply = useCallback((seq: number) => {
    setEditing(undefined);
    setReplyTo(seq);
  }, []);

  const isGroup = groupIdOf(peer) !== undefined;
  const name = isGroup ? (group?.name ?? '') : peer;
  const isBlocked = person?.isBlocked ?? false;
  const canSend = isGroup ? group?.status === 'joined' : !isBlocked && !contact?.hasNewKeys;
  const find = (seq: number | undefined) => messages?.find((message) => message.seq === seq);
  const calls = useContext(CallsContext);
  const answered = find(replyTo);
  const edited = find(editing);
  const chosen = find(selected);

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
        <Avatar name={name} isGroup={isGroup} />
        <div className="conversation-title">
          <h2 ref={heading} tabIndex={-1}>
            {name}
          </h2>
          {!contact?.hasNewKeys && (
            <p className={isTyping ? 'is-typing' : undefined}>
              {isTyping
                ? `${peer} is writing`
                : group
                  ? describeGroup(group)
                  : !isGroup && (isOnline ? 'Online. ' : '') + describeProtection(peer, contact)}
            </p>
          )}
        </div>
        {calls && canSend && !isGroup && (
          <>
            <button
              type="button"
              className="icon-button"
              onClick={() => {
                calls.start(peer, 'voice');
              }}
            >
              <Icon name="phone" />
              <span className="visually-hidden">Voice call</span>
            </button>
            <button
              type="button"
              className="icon-button video-call"
              onClick={() => {
                calls.start(peer, 'video');
              }}
            >
              <Icon name="video" />
              <span className="visually-hidden">Video call</span>
            </button>
          </>
        )}
        <TimerButton
          client={client}
          chat={peer}
          canChange={canSend && (!isGroup || (group?.isAdmin === true && !client.isLinked))}
        />
        {contact && (
          <button
            ref={safetyButton}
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

      <Pinned messages={pinned} onShow={goTo} />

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
        aria-label={isGroup ? `Messages in ${name}` : `Messages with ${peer}`}
        aria-relevant="additions"
        tabIndex={0}
        onScroll={({ currentTarget }) => {
          setIsAway(currentTarget.scrollTop < -AWAY);
        }}
      >
        <div className="transcript">
          {!messages && <Loading label="Loading messages" />}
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
              {isGroup ? (
                <p>This group is not in this browser.</p>
              ) : (
                <>
                  <Avatar name={peer} isLarge />
                  <p>No messages with {peer} yet. Write the first one below.</p>
                  {canSend && !isContact(person) && (
                    <button
                      type="button"
                      className="button is-quiet"
                      onClick={() => {
                        attempt(client.addContact(peer));
                      }}
                    >
                      Ask to be contacts
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {messages?.map((message, index) => {
            const previous = messages[index - 1];
            return (
              <div key={message.seq} className="entry">
                {(!previous || !isSameDay(previous.sentAt, message.sentAt)) && (
                  <h3 className="day">{formatDay(message.sentAt)}</h3>
                )}
                {message.seq === newFrom && (
                  <p className="new-line">
                    <span>New messages</span>
                  </p>
                )}
                {message.event ? (
                  <p className="event">
                    {message.event.kind === 'call' && (
                      <Icon name={message.event.media === 'video' ? 'video' : 'phone'} />
                    )}
                    {describeEvent(message.event, client.username)}
                  </p>
                ) : (
                  <Message
                    message={message}
                    startsGroup={startsGroup(previous, message)}
                    us={client.username}
                    isOffline={status !== 'online'}
                    isRefused={isRefused}
                    onSendAgain={canSend ? sendAgain : undefined}
                    onReply={canSend ? reply : undefined}
                    onReact={canSend ? react : undefined}
                    onMore={setSelected}
                    onOpenFile={openFile}
                    hidesPreviews={!isGroup && person?.relation !== 'accepted'}
                    onShow={goTo}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {isAway && (
        <div className="to-newest">
          <button type="button" className="icon-button" onClick={scrollToNewest}>
            <Icon name="down" />
            <span className="visually-hidden">To the newest message</span>
          </button>
        </div>
      )}

      {isBlocked ? (
        <BlockedBar client={client} peer={peer} isPending={person?.isBlockPending ?? false} />
      ) : contact?.hasNewKeys ? (
        <KeyChangeWarning
          client={client}
          peer={peer}
          wasVerified={contact.wasVerified}
          isRecovered={contact.isRecovered}
          onCompare={onCompare}
        />
      ) : isGroup && group?.status !== 'joined' ? (
        group && <GroupBar client={client} group={group} />
      ) : (
        <>
          {person?.relation === 'incoming' && (
            <RequestBar client={client} peer={peer} onDecline={onDecline} />
          )}
          <Composer
            key={edited ? edited.seq : 'new'}
            client={client}
            peer={peer}
            name={name}
            replyTo={
              answered && {
                ...answered,
                author: isIncoming(answered) ? (answered.from ?? peer) : 'yourself',
              }
            }
            editing={edited}
            onCancel={() => {
              setReplyTo(undefined);
              setEditing(undefined);
            }}
            onSent={scrollToNewest}
          />
        </>
      )}

      {chosen && (
        <MessageActions
          key={chosen.seq}
          client={client}
          chat={peer}
          message={chosen}
          canSend={canSend}
          canPin={!isGroup || (group?.isAdmin ?? false)}
          onReply={() => {
            reply(chosen.seq);
          }}
          onEdit={() => {
            setReplyTo(undefined);
            setEditing(chosen.seq);
          }}
          onClose={() => {
            setSelected(undefined);
          }}
        />
      )}
    </main>
  );
}

/** Returns a function that scrolls to a message, and first loads it if it is an older one. */
function useGoTo(
  client: ChatClient,
  peer: string,
  messages: ChatMessage[] | undefined,
  firstShown: number | undefined,
  setLimit: (change: (limit: number) => number) => void,
): (seq: number) => void {
  const attempt = useAttempt();
  /** Where to go as soon as it is loaded. */
  const target: RefObject<number | undefined> = useRef(undefined);
  const goTo = useCallback(
    (seq: number) => {
      if (scrollToMessage(seq)) return;
      target.current = seq;
      const load = async () => {
        const distance = await client.distanceTo(peer, seq);
        // Some more, to see what it was about.
        setLimit((limit) => Math.max(limit, distance + 20));
      };
      attempt(load());
    },
    [attempt, client, peer, setLimit],
  );
  useEffect(() => {
    if (firstShown !== undefined) goTo(firstShown);
  }, [firstShown, goTo]);
  useEffect(() => {
    if (target.current !== undefined && scrollToMessage(target.current)) {
      target.current = undefined;
    }
  }, [messages]);
  return goTo;
}

/** The focus also marks the message. Returns false if it is not on the page. */
function scrollToMessage(seq: number): boolean {
  const element = document.getElementById(`message-${String(seq)}`);
  element?.scrollIntoView({ block: 'center' });
  element?.focus({ preventScroll: true });
  return element !== null;
}

/** The newest pinned message. Pressing it goes there, and shows the one pinned before. */
function Pinned({ messages, onShow }: { messages: ChatMessage[]; onShow: (seq: number) => void }) {
  const [steps, setSteps] = useState(0);
  const index = steps % Math.max(messages.length, 1);
  const message = messages.at(-1 - index);
  if (!message) return null;
  return (
    <button
      type="button"
      className="pinned"
      onClick={() => {
        onShow(message.seq);
        setSteps(steps + 1);
      }}
    >
      <Icon name="pin" />
      <span className="pinned-text">
        <strong>
          {messages.length === 1
            ? 'Pinned'
            : `Pinned ${String(messages.length - index)} of ${String(messages.length)}`}
        </strong>{' '}
        {excerpt(message)}
      </span>
    </button>
  );
}

const isContact = (person: Person | undefined) =>
  person?.relation === 'accepted' || person?.relation === 'requested';

const describeGroup = ({ members }: GroupInfo) =>
  `${countOf(members.length, 'member')}. Encrypted for each of them`;

/** Claims no more than the app has checked. */
function describeProtection(peer: string, contact: ContactInfo | undefined): string {
  if (!contact) return 'Encrypted in your browser';
  return contact.isVerified ? `Encrypted for ${peer} only` : 'Encrypted, keys not compared yet';
}

function startsGroup(previous: ChatMessage | undefined, message: ChatMessage): boolean {
  return (
    !previous ||
    previous.event !== undefined ||
    previous.from !== message.from ||
    isIncoming(previous) !== isIncoming(message) ||
    message.sentAt - previous.sentAt > GROUP_MS ||
    !isSameDay(previous.sentAt, message.sentAt)
  );
}
