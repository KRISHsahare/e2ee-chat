import { Icon } from './Icon.tsx';
import { useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import type { Person } from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { Avatar } from './Avatar.tsx';
import { DeclineDialog } from './ChatBar.tsx';
import { PageHeader } from './PageHeader.tsx';
import { isFocusLost, peerLink, usePeople } from './hooks.ts';

/** Everyone we know, by where we stand with them. */
export function Contacts({ client, onFind }: { client: ChatClient; onFind: () => void }) {
  const attempt = useAttempt();
  const people = usePeople(client);
  const [declining, setDeclining] = useState('');
  const declineDialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const hasActed = useRef(false);
  const act = (task: Promise<void>, done: string) => {
    hasActed.current = true;
    attempt(task, done);
  };
  // The row leaves its list, and takes the button that was pressed with it.
  useEffect(() => {
    if (!hasActed.current || !isFocusLost()) return;
    hasActed.current = false;
    title.current?.focus({ preventScroll: true });
  }, [people]);
  const having = (relation: Person['relation']) =>
    people?.filter((person) => person.relation === relation && !person.isBlocked) ?? [];
  const incoming = having('incoming');
  const requested = having('requested');
  const accepted = having('accepted');
  const blocked = people?.filter(({ isBlocked }) => isBlocked) ?? [];

  return (
    <main className="settings">
      <PageHeader title="Contacts" />

      {incoming.length > 0 && (
        <section>
          <h3>Requests</h3>
          <PersonList people={incoming}>
            {({ username }) => (
              <span className="button-row">
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    act(client.addContact(username), `${username} is now a contact`);
                  }}
                >
                  Accept<span className="visually-hidden"> {username}</span>
                </button>
                <button
                  type="button"
                  className="button is-quiet"
                  onClick={() => {
                    setDeclining(username);
                    declineDialog.current?.showModal();
                  }}
                >
                  Decline<span className="visually-hidden"> {username}</span>
                </button>
              </span>
            )}
          </PersonList>
          <p className="hint">
            Open a request to read it first, or to block the sender. Declining deletes it, and they
            are not told.
          </p>
        </section>
      )}

      <section>
        <h3 ref={title} tabIndex={-1}>
          Your contacts
        </h3>
        {people && accepted.length === 0 && (
          <p>None yet. Look someone up by their exact username, and ask them or write to them.</p>
        )}
        <PersonList people={accepted} />
        <button type="button" className="button is-quiet" onClick={onFind}>
          <Icon name="plus" />
          Find someone
        </button>
      </section>

      {requested.length > 0 && (
        <section>
          <h3>Not answered yet</h3>
          <PersonList people={requested} />
          <p className="hint">They have your request. You can write to them already.</p>
        </section>
      )}

      {blocked.length > 0 && (
        <section>
          <h3>Blocked</h3>
          <p className="hint">The server refuses messages between you, in both directions.</p>
          <PersonList people={blocked}>
            {({ username }) => (
              <button
                type="button"
                className="button is-quiet"
                onClick={() => {
                  act(client.setBlocked(username, false), `${username} is not blocked any more`);
                }}
              >
                Unblock<span className="visually-hidden"> {username}</span>
              </button>
            )}
          </PersonList>
        </section>
      )}
      <DeclineDialog
        peer={declining}
        dialog={declineDialog}
        onDecline={() => {
          act(client.declineContact(declining), `The request from ${declining} was declined`);
        }}
      />
    </main>
  );
}

function PersonList({
  people,
  children,
}: {
  people: Person[];
  children?: (person: Person) => React.ReactNode;
}) {
  return (
    <ul className="members">
      {people.map((person) => (
        <li key={person.username}>
          <Avatar name={person.username} />
          <p>
            <a href={peerLink(person.username)}>{person.username}</a>
            {person.name && <span className="hint">{person.name}</span>}
          </p>
          {children?.(person)}
        </li>
      ))}
    </ul>
  );
}
