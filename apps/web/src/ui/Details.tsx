import { EventList } from './SecurityEvents.tsx';
import { useRef } from 'react';
import type { ChatClient, ContactInfo } from '../client/chat-client.ts';
import type { Person, Relation } from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { Avatar } from './Avatar.tsx';
import { BlockDialog } from './ChatBar.tsx';
import { ChatOptions } from './ChatOptions.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { TimerSection } from './Timer.tsx';
import { formatMoment } from './format.ts';
import { peerLink, useFocusIfLost, useSecurityEvents } from './hooks.ts';
import { useVerifiedFade } from './motion.ts';
import { countOf } from './texts.ts';

interface DetailsProps {
  client: ChatClient;
  peer: string;
  contact: ContactInfo | undefined;
  person: Person | undefined;
  /** Whether this was opened. */
  isShown: boolean;
  onCompare: () => void;
  /** Left out when there is nothing to delete. */
  onDelete: (() => void) | undefined;
}

const NONE: ReadonlySet<number> = new Set();

export function Details({
  client,
  peer,
  contact,
  person,
  isShown,
  onCompare,
  onDelete,
}: DetailsProps) {
  const attempt = useAttempt();
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusIfLost(heading, isShown);
  const check = describeCheck(peer, contact);
  const events = useSecurityEvents(client)?.filter(({ user }) => user === peer) ?? [];
  const state = useRef<HTMLParagraphElement>(null);
  useVerifiedFade(state, peer, contact?.isVerified);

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
        <Profile person={person} />
      </div>

      <ContactSection client={client} peer={peer} person={person} />

      <section>
        <h3>Keys</h3>
        <p ref={state} className={`check is-${check.state}`} aria-live="polite">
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

      {contact && (contact.missingMessages > 0 || contact.unconfirmedMessages > 0) && (
        <section>
          <h3>Missing messages</h3>
          {contact.missingMessages > 0 && (
            <p>
              {countOf(contact.missingMessages, 'message')} from {peer} did not arrive, although
              later ones did.
            </p>
          )}
          {contact.unconfirmedMessages > 0 && (
            <p>
              {countOf(contact.unconfirmedMessages, 'message')} from you did not reach {peer},
              although later ones did.
            </p>
          )}
          <p className="hint">
            The server may be holding them back. It can also be something small, like a delivery
            confirmation. If the server held back everything, {peer} would only seem to be offline.
          </p>
        </section>
      )}

      {events.length > 0 && (
        <section>
          <h3>Key history</h3>
          <EventList events={events} fresh={NONE} />
        </section>
      )}

      <TimerSection
        client={client}
        chat={peer}
        canChange={!person?.isBlocked && !contact?.hasNewKeys}
      />

      <ChatOptions client={client} chat={peer} />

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

/** What someone says about themselves. Nobody has checked it, so the username stays above it. */
function Profile({ person }: { person: Person | undefined }) {
  if (!person?.name && !person?.about) return null;
  return (
    <div className="profile">
      {person.name && <p>Calls themselves “{person.name}”</p>}
      {person.about && <p>{person.about}</p>}
    </div>
  );
}

function ContactSection({
  client,
  peer,
  person,
}: {
  client: ChatClient;
  peer: string;
  person: Person | undefined;
}) {
  const attempt = useAttempt();
  const blockDialog = useRef<HTMLDialogElement>(null);
  const removeDialog = useRef<HTMLDialogElement>(null);
  const relation = person?.relation ?? 'none';

  return (
    <section>
      <h3>Contact</h3>
      <p className="hint">{RELATION_TEXT[relation](peer)}</p>
      <div className="button-row">
        {!person?.isBlocked && relation !== 'accepted' && relation !== 'requested' && (
          <button
            type="button"
            className="button is-quiet"
            onClick={() => {
              attempt(client.addContact(peer));
            }}
          >
            {relation === 'incoming' ? 'Accept request' : 'Ask to be contacts'}
          </button>
        )}
        {(relation === 'accepted' || relation === 'requested') && (
          <button
            type="button"
            className="button is-quiet"
            onClick={() => removeDialog.current?.showModal()}
          >
            Remove contact
          </button>
        )}
        {person?.isBlocked ? (
          <button
            type="button"
            className="button is-quiet"
            onClick={() => {
              attempt(client.setBlocked(peer, false));
            }}
          >
            Unblock
          </button>
        ) : (
          <button
            type="button"
            className="button is-quiet"
            onClick={() => blockDialog.current?.showModal()}
          >
            <Icon name="block" />
            Block
          </button>
        )}
      </div>
      {person?.isBlockPending && (
        <p className="hint">The server learns about this as soon as you are online.</p>
      )}
      <BlockDialog client={client} peer={peer} dialog={blockDialog} />
      <ConfirmDialog
        dialog={removeDialog}
        title={`Remove ${peer} from your contacts?`}
        cancel="Keep contact"
        confirm="Remove contact"
        onConfirm={() => {
          attempt(client.removeContact(peer));
        }}
      >
        <p>
          {peer} no longer gets changes to your profile, and does not learn what you have read. To
          be contacts again, one of you has to ask. The chat stays.
        </p>
      </ConfirmDialog>
    </section>
  );
}

const RELATION_TEXT: Record<Relation, (peer: string) => string> = {
  accepted: (peer) => `You and ${peer} are contacts. You see each other’s profile.`,
  requested: (peer) => `${peer} has not answered yet.`,
  incoming: (peer) => `${peer} wants to contact you.`,
  declined: (peer) => `You declined. You only hear from ${peer} again if you write to them.`,
  none: (peer) => `${peer} is not one of your contacts.`,
};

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
      explanation: `${contact.wasVerified ? 'You had compared the old ones. ' : ''}Nothing is sent until you accept the new keys.`,
    };
  }
  return contact.isVerified
    ? {
        state: 'verified',
        icon: 'shieldCheck',
        title: 'Compared by you',
        explanation: `${contact.verifiedAt === null ? '' : `On ${formatMoment(contact.verifiedAt)}. `}If ${peer}’s keys ever change, this mark disappears and sending stops.`,
      }
    : {
        state: 'unknown',
        icon: 'shield',
        title: 'Not compared yet',
        explanation: `The server gave you these keys. Compare the numbers with ${peer} to be sure that they are real.`,
      };
}
