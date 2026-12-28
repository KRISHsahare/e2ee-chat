import { memo, useRef } from 'react';
import {
  type MessageStatus,
  type Problem,
  type Quote,
  type ShownMessage,
  isIncoming,
} from '../client/key-store.ts';
import { Attachment, type OpenFile } from './Attachment.tsx';
import { Avatar } from './Avatar.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { formatMoment, formatTime } from './format.ts';
import { useNewReactions } from './motion.ts';
import { useSwipe } from './swipe.ts';
import { countOf, describeTime, excerpt } from './texts.ts';

const STATUS: Partial<Record<MessageStatus, { text: string; icon: IconName }>> = {
  sending: { text: 'Sending', icon: 'clock' },
  sent: { text: 'Sent', icon: 'check' },
  delivered: { text: 'Delivered', icon: 'checks' },
  read: { text: 'Read', icon: 'eye' },
  failed: { text: 'Not sent', icon: 'alert' },
  unreadable: { text: 'Could not decrypt', icon: 'alert' },
};
/** The invisible copy keeps room for it, so the message does not change its width with each step. */
const LONGEST_STEP = 'Delivered';
const WAITING = { text: 'Waiting for a connection', icon: 'clock' } as const;
const REFUSED = { text: 'The server cannot take it now. Trying again', icon: 'clock' } as const;
const UNDELIVERED = { text: 'Not delivered', icon: 'alert' } as const;
const BLOCKED = { text: 'Blocked, the keys changed', icon: 'shieldAlert' } as const;

interface MessageProps {
  message: ShownMessage;
  startsGroup: boolean;
  /** Our own username. */
  us?: string;
  /** Nothing can be sent at the moment. */
  isOffline?: boolean;
  /** The server is there, but could not store the last message. */
  isRefused?: boolean;
  /** Left out while sending is blocked. */
  onSendAgain?: ((seq: number) => void) | undefined;
  /** Left out where nothing can be sent. */
  onReply?: ((seq: number) => void) | undefined;
  onReact?: ((seq: number, emoji: string | null) => void) | undefined;
  onMore?: ((seq: number) => void) | undefined;
  /** Fetches and decrypts the file of a message. */
  onOpenFile?: OpenFile | undefined;
  /** For people who are not contacts. */
  hidesPreviews?: boolean;
  /** Scrolls to another message. */
  onShow?: ((seq: number) => void) | undefined;
}

/** One message. The text is always plain text: React escapes it, and links and formatting are
 * deliberately not supported. */
export const Message = memo(
  function Message({
    message,
    startsGroup,
    us = '',
    isOffline = false,
    isRefused = false,
    onSendAgain,
    onReply,
    onReact,
    onMore,
    onOpenFile,
    hidesPreviews = false,
    onShow,
  }: MessageProps) {
    const { seq, peer, status, text, sentAt, problem, from, quote, deliveries, file } = message;
    const isTheirs = isIncoming(message);
    const author = isTheirs ? (from ?? peer) : 'You';
    const isBlocked = status === 'unreadable' && problem === 'identity_changed';
    const shown = isBlocked
      ? BLOCKED
      : message.isUndelivered
        ? UNDELIVERED
        : status === 'sending' && isOffline
          ? WAITING
          : status === 'sending' && isRefused
            ? REFUSED
            : STATUS[status];
    const isPlain = !message.isDeleted && status !== 'unreadable' && status !== 'unsupported';
    const canReply = onReply && isPlain && status !== 'failed' && message.id !== null;
    const reply = () => onReply?.(seq);
    const swipe = useSwipe(canReply ? reply : undefined);
    const failures = Object.values(deliveries ?? {}).filter((step) => step === 'failed').length;
    const classes = [
      'message',
      `is-${status}`,
      isTheirs ? 'from-peer' : 'from-us',
      startsGroup ? 'starts-group' : '',
    ];

    return (
      <article id={`message-${String(seq)}`} className={classes.join(' ')} tabIndex={-1} {...swipe}>
        {from && isTheirs && startsGroup ? (
          <h4 className="message-author">
            <Avatar name={author} isSmall />
            {author}
          </h4>
        ) : (
          <h4 className="visually-hidden">{author}</h4>
        )}
        <div className="message-row">
          {canReply && (
            <span className="swipe-icon">
              <Icon name="reply" />
            </span>
          )}
          <div className="message-body" dir="auto">
            {message.isForwarded && (
              <p className="message-note">
                <Icon name="forward" />
                Forwarded
              </p>
            )}
            {message.replyTo !== undefined && quote !== undefined && (
              <Quoted quote={quote} us={us} onShow={onShow} />
            )}
            {status === 'unreadable' ? (
              <p>{problem && explain(problem, peer)}</p>
            ) : status === 'unsupported' ? (
              <p>
                <em>This message needs a newer version of the app, so it cannot be shown.</em>
              </p>
            ) : message.isDeleted ? (
              <p>
                <em>This message was deleted.</em>
              </p>
            ) : (
              file &&
              onOpenFile && (
                <Attachment
                  seq={seq}
                  file={file}
                  author={author}
                  hidesPreview={hidesPreviews && isTheirs}
                  onOpen={onOpenFile}
                />
              )
            )}
            {isPlain && (text !== '' || !file) && (
              <p
                className="message-text"
                data-time={`${message.expiresIn === undefined ? '' : '\u2003 '}${message.isLate ? 'Arrived late ' : ''}${message.version === undefined ? '' : 'Edited '}${formatTime(sentAt)}`}
                data-status={
                  shown && shown.text.length > LONGEST_STEP.length ? shown.text : LONGEST_STEP
                }
              >
                {text}
              </p>
            )}
            <p className="message-meta">
              {message.isLate && (
                <span title="Later messages were here first. The server may have held this one back.">
                  Arrived late
                </span>
              )}
              {isPlain && message.version !== undefined && <span>Edited</span>}
              {message.expiresIn !== undefined && (
                <span className="message-status" title={describeExpiry(message)}>
                  <Icon name="timer" />
                  <span className="visually-hidden">{describeExpiry(message)}</span>
                </span>
              )}
              <time dateTime={new Date(sentAt).toISOString()} title={formatMoment(sentAt)}>
                {formatTime(sentAt)}
              </time>
              {shown && (
                <span className="message-status" title={shown.text}>
                  <Icon name={shown.icon} />
                  <span className="message-status-text">{shown.text}</span>
                </span>
              )}
            </p>
          </div>
          {onMore && (
            <div className="message-tools">
              {canReply && (
                <button type="button" className="icon-button reply-button" onClick={reply}>
                  <Icon name="reply" />
                  <span className="visually-hidden">Reply</span>
                </button>
              )}
              <button
                type="button"
                className="icon-button"
                onClick={() => {
                  onMore(seq);
                }}
              >
                <Icon name="more" />
                <span className="visually-hidden">More about this message</span>
              </button>
            </div>
          )}
        </div>
        <Reactions message={message} us={us} onReact={onReact} />
        {failures > 0 && status !== 'failed' && (
          <p className="message-problem">Not sent to {countOf(failures, 'member')}</p>
        )}
        {(message.isUndelivered || (status === 'failed' && problem)) && (
          <p className="message-problem">
            {message.isUndelivered
              ? explainUndelivered(deliveries ? null : peer)
              : deliveries
                ? 'This could not be sent to anyone in the group.'
                : problem && explain(problem, peer)}{' '}
            {onSendAgain && !(message.isUndelivered && deliveries) && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  onSendAgain(seq);
                }}
              >
                Send again
              </button>
            )}
          </p>
        )}
      </article>
    );
  },
  // Messages are loaded again after every change, as new but mostly equal objects.
  (before, after) =>
    before.startsGroup === after.startsGroup &&
    ((before.isOffline === after.isOffline && before.isRefused === after.isRefused) ||
      after.message.status !== 'sending') &&
    before.onSendAgain === after.onSendAgain &&
    before.onReply === after.onReply &&
    before.onReact === after.onReact &&
    before.onMore === after.onMore &&
    before.hidesPreviews === after.hidesPreviews &&
    before.message.disappearsAt === after.message.disappearsAt &&
    before.message.seq === after.message.seq &&
    before.message.status === after.message.status &&
    before.message.isUndelivered === after.message.isUndelivered &&
    before.message.revision === after.message.revision &&
    before.message.quote?.text === after.message.quote?.text &&
    before.message.quote?.isDeleted === after.message.quote?.isDeleted &&
    (before.message.quote === null) === (after.message.quote === null),
);

function Quoted({
  quote,
  us,
  onShow,
}: {
  quote: Quote | null;
  us: string;
  onShow: MessageProps['onShow'];
}) {
  // The other user could claim anything about it, so nothing they say about it is shown.
  if (!quote) return <p className="quote">A message that is not in this browser</p>;
  return (
    <button
      type="button"
      className="quote"
      onClick={() => {
        onShow?.(quote.seq);
      }}
    >
      <span className="visually-hidden">Reply to </span>
      <strong>{quote.author === us ? 'You' : quote.author}</strong>
      <span className="quote-text">{excerpt(quote)}</span>
    </button>
  );
}

function Reactions({
  message: { seq, reactions = {} },
  us,
  onReact,
}: {
  message: ShownMessage;
  us: string;
  onReact: MessageProps['onReact'];
}) {
  const list = useRef<HTMLUListElement>(null);
  useNewReactions(list);
  const users = Map.groupBy(Object.keys(reactions), (user) => reactions[user]?.emoji ?? null);
  users.delete(null);
  if (users.size === 0) return null;
  return (
    <ul ref={list} className="reactions" aria-label="Reactions">
      {Array.from(users, ([emoji, names]) => {
        const isOurs = names.includes(us);
        const label = names.map((name) => (name === us ? 'you' : name)).join(', ');
        return (
          <li key={emoji}>
            <button
              type="button"
              aria-pressed={isOurs}
              title={label}
              disabled={!onReact}
              onClick={() => {
                onReact?.(seq, isOurs ? null : emoji);
              }}
            >
              {emoji}
              <span className="visually-hidden"> from {label}</span>
              {names.length > 1 && <span aria-hidden> {names.length}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function describeExpiry(message: ShownMessage): string {
  const { expiresIn = 0, disappearsAt } = message;
  if (disappearsAt !== undefined) return `Disappears ${formatMoment(disappearsAt)}`;
  return `Disappears ${describeTime(expiresIn)} after it is ${isIncoming(message) ? 'read' : 'sent'}`;
}

/** Only what is known: it may have arrived while the confirmation got lost. */
const explainUndelivered = (peer: string | null) =>
  peer === null
    ? 'Not every member confirmed that this arrived, and the server has deleted its copy.'
    : `${peer} never confirmed that this arrived, and the server has deleted its copy.`;

function explain(problem: Problem, peer: string): string {
  switch (problem) {
    case 'identity_changed':
      return `Blocked, because the keys for ${peer} have changed. Someone may be trying to read your messages. Contact ${peer} another way.`;
    case 'invalid_keys':
      return `The server sent keys for ${peer} that are not genuine, so nothing was sent.`;
    case 'unknown_user':
      return `${peer} does not have an account.`;
    case 'blocked':
      return `You cannot exchange messages with ${peer}.`;
    case 'file_quota':
      return 'Your files have used up your space on the server. Delete some for everyone, or wait until the server deletes old ones.';
    case 'file_refused':
      return 'The server refused this file. It may be full.';
    case 'old_app':
      return `The app of ${peer} is too old to receive messages from a linked device. Write to them from your first device.`;
    case 'unreadable':
      return `A message arrived from ${peer}, but it could not be decrypted. Ask them to send it again.`;
  }
}
