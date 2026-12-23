import { type SubmitEvent, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { LIMITS } from '../client/content.ts';
import { MAX_MEMBERS } from '../client/groups.ts';
import { useAttempt } from './attempt.ts';
import { Icon } from './Icon.tsx';
import { PickList } from './PickList.tsx';
import { contactChoices } from './choices.ts';
import { HOME_LINK, peerLink, useFocusIfLost, usePeople } from './hooks.ts';

export function NewGroup({ client }: { client: ChatClient }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusIfLost(heading);
  const attempt = useAttempt();
  const people = usePeople(client);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (name.trim() === '') {
      setError('Give the group a name.');
    } else if (picked.length === 0) {
      setError('Choose at least one contact.');
    } else if (picked.length >= MAX_MEMBERS) {
      setError(`A group can have ${String(MAX_MEMBERS)} members, including you.`);
    } else {
      attempt(
        client.createGroup(name, picked).then((chat) => {
          location.hash = peerLink(chat);
        }),
      );
    }
  };

  return (
    <main className="settings">
      <header className="settings-header">
        <a href={HOME_LINK} className="icon-button back">
          <Icon name="back" />
          <span className="visually-hidden">Back to the chats</span>
        </a>
        <h2 ref={heading} tabIndex={-1}>
          New group
        </h2>
      </header>
      <form className="form" onSubmit={submit} noValidate>
        <label htmlFor="new-group-name">Group name</label>
        <input
          id="new-group-name"
          value={name}
          maxLength={LIMITS.name}
          aria-describedby="new-group-error"
          onChange={({ target }) => {
            setName(target.value);
            setError(null);
          }}
        />
        <PickList
          legend="Who do you want to invite?"
          choices={contactChoices(people)}
          picked={picked}
          empty="You can only invite contacts, and you have none yet. Look someone up by their username first."
          onPick={(next) => {
            setPicked(next);
            setError(null);
          }}
        />
        <p className="hint">
          Everyone in the group sees all members. A group has at most {MAX_MEMBERS} of them, because
          each message is encrypted for every member separately.
        </p>
        <p id="new-group-error" className="error" role="alert">
          {error}
        </p>
        <button type="submit" className="button">
          Create group
        </button>
      </form>
    </main>
  );
}
