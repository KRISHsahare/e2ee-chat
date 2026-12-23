import { memo } from 'react';
import {
  type ChatMessage,
  type MessageStatus,
  type Problem,
  isIncoming,
} from '../client/key-store.ts';
import { formatTime } from './format.ts';

const STATUS_TEXT: Record<MessageStatus, string | null> = {
  sending: 'Sending',
  sent: 'Sent',
  delivered: 'Delivered',
  failed: 'Not sent',
  received: null,
  unsupported: null,
  unreadable: 'Could not decrypt',
};

interface MessageProps {
  message: ChatMessage;
  startsGroup: boolean;
}

/** One entry in the transcript. The text is always plain text: React escapes it, and links and
 * formatting are deliberately not supported. */
export const Message = memo(
  function Message({ message, startsGroup }: MessageProps) {
    const { peer, status, text, sentAt, problem } = message;
    const isTheirs = isIncoming(message);
    const statusText = STATUS_TEXT[status];

    return (
      <article className={`message is-${status} ${isTheirs ? 'from-peer' : 'from-us'}`}>
        <h4 className={startsGroup ? 'message-author' : 'visually-hidden'}>
          {isTheirs ? peer : 'You'}
        </h4>
        <div className="message-body">
          {status === 'unreadable' ? (
            <p className="message-problem">{problem && explain(problem, peer)}</p>
          ) : status === 'unsupported' ? (
            <p>
              <em>This message needs a newer version of the app, so it cannot be shown.</em>
            </p>
          ) : (
            <p className="message-text" dir="auto">
              {text}
            </p>
          )}
          {status === 'failed' && problem && (
            <p className="message-problem">{explain(problem, peer)}</p>
          )}
        </div>
        <p className="message-meta">
          <time dateTime={new Date(sentAt).toISOString()}>{formatTime(sentAt)}</time>
          {statusText && <span className="message-status">{statusText}</span>}
        </p>
      </article>
    );
  },
  // Messages are loaded again after every change, as new but mostly equal objects.
  (before, after) =>
    before.startsGroup === after.startsGroup &&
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
