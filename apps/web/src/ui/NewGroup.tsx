import { type SubmitEvent, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { LIMITS } from '../client/content.ts';
import { MAX_MEMBERS } from '../client/groups.ts';
import { useAttempt } from './attempt.ts';
import { PageHeader } from './PageHeader.tsx';
import { PickList } from './PickList.tsx';
import { GROUPS_ELSEWHERE } from './texts.ts';
import { contactChoices } from './choices.ts';
import { peerLink, usePeople } from './hooks.ts';

export function NewGroup({ client, onFind }: { client: ChatClient; onFind: () => void }) {
  const attempt = useAttempt();
  const people = usePeople(client);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (isBusy) return; // A double click would make two groups.
    if (name.trim() === '') {
      setError('Give the group a name.');
      nameField.current?.focus();
    } else if (picked.length === 0) {
      setError('Choose at least one contact.');
    } else if (picked.length >= MAX_MEMBERS) {
      setError(`A group can have ${String(MAX_MEMBERS)} members, including you.`);
    } else {
      setIsBusy(true);
      attempt(
        client
          .createGroup(name, picked)
          .then((chat) => {
            location.hash = peerLink(chat);
          })
          .finally(() => {
            setIsBusy(false);
          }),
      );
    }
  };

  if (client.isLinked) {
    return (
      <main className="settings">
        <PageHeader title="New group" />
        <section>
          <h3>Not in this browser</h3>
          <p>{GROUPS_ELSEWHERE}</p>
        </section>
      </main>
    );
  }
  return (
    <main className="settings">
      <PageHeader title="New group" />
      <form className="form" onSubmit={submit} noValidate>
        <label htmlFor="new-group-name">Group name</label>
        <input
          ref={nameField}
          id="new-group-name"
          value={name}
          maxLength={LIMITS.name}
          aria-describedby="new-group-error"
          aria-invalid={error !== null && name.trim() === ''}
          onChange={({ target }) => {
            setName(target.value);
            setError(null);
          }}
        />
        <PickList
          legend="Who do you want to invite?"
          choices={contactChoices(people)}
          picked={picked}
          empty={
            <>
              You can only invite contacts, and you have none yet.{' '}
              <button type="button" className="text-button" onClick={onFind}>
                Find someone
              </button>
            </>
          }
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
        <button type="submit" className="button" aria-disabled={isBusy}>
          {isBusy ? 'Creating the group' : 'Create group'}
          {!isBusy && picked.length > 0 && ` and invite ${String(picked.length)}`}
        </button>
      </form>
    </main>
  );
}
