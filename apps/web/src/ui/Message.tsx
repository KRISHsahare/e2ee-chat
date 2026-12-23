import { memo } from 'react';
import {
  type ChatMessage,
  type MessageStatus,
  type Problem,
  isIncoming,
} from '../client/key-store.ts';
import { Icon, type IconName } from './Icon.tsx';
import { formatTime } from './format.ts';

const STATUS: Partial<Record<MessageStatus, { text: string; icon: IconName }>> = {
  sending: { text: 'Sending', icon: 'clock' },
  sent: { text: 'Sent', icon: 'check' },
  delivered: { text: 'Delivered', icon: 'checks' },
  failed: { text: 'Not sent', icon: 'alert' },
  unreadable: { text: 'Could not decrypt', icon: 'alert' },
};
const BLOCKED = { text: 'Blocked, the keys changed', icon: 'shieldAlert' } as const;

interface MessageProps {
  message: ChatMessage;
  startsGroup: boolean;
  /** Left out while sending is blocked. */
  onSendAgain?: ((seq: number) => void) | undefined;
}

/** One message. The text is always plain text: React escapes it, and links and formatting are
 * deliberately not supported. */
export const Message = memo(
  function Message({ message, startsGroup, onSendAgain }: MessageProps) {
    const { seq, peer, status, text, sentAt, problem } = message;
    const isTheirs = isIncoming(message);
    const isBlocked = status === 'unreadable' && problem === 'identity_changed';
    const shown = isBlocked ? BLOCKED : STATUS[status];
    const classes = [
      'message',
      `is-${status}`,
      isTheirs ? 'from-peer' : 'from-us',
      startsGroup ? 'starts-group' : '',
    ];

    return (
      <article className={classes.join(' ')}>
        <h4 className="visually-hidden">{isTheirs ? peer : 'You'}</h4>
        <div className="message-body" dir="auto">
          {status === 'unreadable' ? (
            <p>{problem && explain(problem, peer)}</p>
          ) : status === 'unsupported' ? (
            <p>
              <em>This message needs a newer version of the app, so it cannot be shown.</em>
            </p>
          ) : (
            <p className="message-text" data-time={formatTime(sentAt)} data-status={shown?.text}>
              {text}
            </p>
          )}
          <p className="message-meta">
            <time dateTime={new Date(sentAt).toISOString()}>{formatTime(sentAt)}</time>
            {shown && (
              <span className="message-status" title={shown.text}>
                <Icon name={shown.icon} />
                <span className="message-status-text">{shown.text}</span>
              </span>
            )}
          </p>
        </div>
        {status === 'failed' && problem && (
          <p className="message-problem">
            {explain(problem, peer)}{' '}
            {onSendAgain && (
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
    before.onSendAgain === after.onSendAgain &&
    before.message.seq === after.message.seq &&
    before.message.status === after.message.status,
);

function explain(problem: Problem, peer: string): string {
  switch (problem) {
    case 'identity_changed':
      return `Blocked, because the keys for ${peer} have changed. Someone may be trying to read your messages. Contact ${peer} another way.`;
    case 'invalid_keys':
      return `The server sent keys for ${peer} that are not genuine, so nothing was sent.`;
    case 'unknown_user':
      return `${peer} does not have an account.`;
    case 'unreadable':
      return `A message arrived from ${peer}, but it could not be decrypted. Ask them to send it again.`;
  }
}
