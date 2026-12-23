import { useRef } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import type { Person } from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { Avatar } from './Avatar.tsx';
import { Icon } from './Icon.tsx';
import { HOME_LINK, peerLink, useFocusIfLost, usePeople } from './hooks.ts';

/** Everyone we know, by where we stand with them. */
export function Contacts({ client }: { client: ChatClient }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusIfLost(heading);
  const attempt = useAttempt();
  const people = usePeople(client);
  const having = (relation: Person['relation']) =>
    people?.filter((person) => person.relation === relation && !person.isBlocked) ?? [];
  const incoming = having('incoming');
  const requested = having('requested');
  const accepted = having('accepted');
  const blocked = people?.filter(({ isBlocked }) => isBlocked) ?? [];

  return (
    <main className="settings">
      <header className="settings-header">
        <a href={HOME_LINK} className="icon-button back">
          <Icon name="back" />
          <span className="visually-hidden">Back to the chats</span>
        </a>
        <h2 ref={heading} tabIndex={-1}>
          Contacts
        </h2>
      </header>

      {incoming.length > 0 && (
        <section>
          <h3>Requests</h3>
          <PersonList people={incoming}>
            {({ username }) => (
              <button
                type="button"
                className="button"
                onClick={() => {
                  attempt(client.addContact(username));
                }}
              >
                Accept<span className="visually-hidden"> {username}</span>
              </button>
            )}
          </PersonList>
          <p className="hint">Open a request to read it, decline it or block the sender.</p>
        </section>
      )}

      <section>
        <h3>Your contacts</h3>
        {accepted.length === 0 ? (
          <p>None yet. Look someone up by their exact username, and ask them or write to them.</p>
        ) : (
          <PersonList people={accepted} />
        )}
      </section>

      {requested.length > 0 && (
        <section>
          <h3>Not answered yet</h3>
          <PersonList people={requested} />
        </section>
      )}

      {blocked.length > 0 && (
        <section>
          <h3>Blocked</h3>
          <PersonList people={blocked}>
            {({ username }) => (
              <button
                type="button"
                className="button is-quiet"
                onClick={() => {
                  attempt(client.setBlocked(username, false));
                }}
              >
                Unblock<span className="visually-hidden"> {username}</span>
              </button>
            )}
          </PersonList>
        </section>
      )}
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
