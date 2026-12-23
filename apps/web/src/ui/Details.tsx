import { useRef } from 'react';
import type { ChatClient, ContactInfo } from '../client/chat-client.ts';
import { useAttempt } from './attempt.ts';
import { Avatar } from './Avatar.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { peerLink, useFocusIfLost } from './hooks.ts';

interface DetailsProps {
  client: ChatClient;
  peer: string;
  contact: ContactInfo | undefined;
  /** Whether this was opened. */
  isShown: boolean;
  onCompare: () => void;
  /** Left out when there is nothing to delete. */
  onDelete: (() => void) | undefined;
}

export function Details({ client, peer, contact, isShown, onCompare, onDelete }: DetailsProps) {
  const attempt = useAttempt();
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusIfLost(heading, isShown);
  const check = describeCheck(peer, contact);

  return (
    <aside className="details" aria-labelledby="details-title">
      <header className="details-header">
        <a href={peerLink(peer)} className="icon-button details-close">
          <Icon name="back" />
          <Icon name="close" />
          <span className="visually-hidden">Close details</span>
        </a>
        <h2 ref={heading} id="details-title" tabIndex={-1}>
          Details
        </h2>
      </header>

      <div className="details-person">
        <Avatar name={peer} isLarge />
        <p>{peer}</p>
      </div>

      <section>
        <h3>Keys</h3>
        <p className={`check is-${check.state}`} aria-live="polite">
          <Icon name={check.icon} />
          <strong>{check.title}</strong>
        </p>
        <p className="hint">{check.explanation}</p>
        {contact && (
          <button type="button" className="button is-quiet" onClick={onCompare}>
            Compare numbers
          </button>
        )}
        {contact?.isVerified && (
          <button
            type="button"
            className="text-button"
            onClick={() => {
              attempt(client.markVerified(peer, false));
            }}
          >
            Undo verification
          </button>
        )}
      </section>

      {onDelete && (
        <section>
          <h3>This chat</h3>
          <p className="hint">On your side, its messages are stored only in this browser.</p>
          <button type="button" className="button is-quiet" onClick={onDelete}>
            <Icon name="trash" />
            Delete chat
          </button>
        </section>
      )}
    </aside>
  );
}

function describeCheck(
  peer: string,
  contact: ContactInfo | undefined,
): { state: string; icon: IconName; title: string; explanation: string } {
  if (!contact) {
    return {
      state: 'unknown',
      icon: 'shield',
      title: 'Not known yet',
      explanation: `Your browser gets ${peer}’s keys with the first message.`,
    };
  }
  if (contact.hasNewKeys) {
    return {
      state: 'changed',
      icon: 'shieldAlert',
      title: 'Changed',
      explanation: 'Nothing is sent until you accept the new keys.',
    };
  }
  return contact.isVerified
    ? {
        state: 'verified',
        icon: 'shieldCheck',
        title: 'Compared by you',
        explanation: `If ${peer}’s keys ever change, this mark disappears and sending stops.`,
      }
    : {
        state: 'unknown',
        icon: 'shield',
        title: 'Not compared yet',
        explanation: `The server gave you these keys. Compare the numbers with ${peer} to be sure that they are real.`,
      };
}
