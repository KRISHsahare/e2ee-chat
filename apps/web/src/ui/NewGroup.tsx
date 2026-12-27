import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { LIMITS } from '../client/content.ts';
import { MAX_MEMBERS, understandsGroup } from '../client/groups.ts';
import { useAttempt } from './attempt.ts';
import { PageHeader } from './PageHeader.tsx';
import { PickList } from './PickList.tsx';
import { GROUPS_ELSEWHERE } from './texts.ts';
import { contactChoices } from './choices.ts';
import { peerLink, usePeople, useStatus } from './hooks.ts';

interface NewGroupProps {
  client: ChatClient;
  onFind: () => void;
  /** A small group that is to go on in a larger one. */
  from?: string;
}

export function NewGroup({ client, onFind, from }: NewGroupProps) {
  const attempt = useAttempt();
  const people = usePeople(client);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [wantsLarge, setWantsLarge] = useState(from !== undefined);
  const [strangers, setStrangers] = useState<string[]>([]);
  useStatus(client); // The server says at the login whether it offers large groups.
  const isLarge = wantsLarge && client.offersLargeGroups;
  const max = MAX_MEMBERS[isLarge ? 2 : 1];
  const outdated = isLarge
    ? picked.filter((user) => {
        const person = people?.find(({ username }) => username === user);
        return !understandsGroup(person ?? {}, 2);
      })
    : [];
  const nameField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (from === undefined) return undefined;
    let isCurrent = true;
    void Promise.all([client.group(from), client.people()]).then(([group, known]) => {
      if (!group || !isCurrent) return;
      const contacts = new Set(contactChoices(known).map(({ key }) => key));
      const others = group.members.map(({ username }) => username);
      setName(group.name);
      setPicked(others.filter((user) => contacts.has(user)));
      setStrangers(others.filter((user) => user !== client.username && !contacts.has(user)));
    });
    return () => {
      isCurrent = false;
    };
  }, [client, from]);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (isBusy) return; // A double click would make two groups.
    if (name.trim() === '') {
      setError('Give the group a name.');
      nameField.current?.focus();
    } else if (picked.length === 0) {
      setError('Choose at least one contact.');
    } else if (picked.length >= max) {
      setError(
        `${isLarge ? 'A large' : 'This'} group can have ${String(max)} members, including you.`,
      );
    } else if (outdated.length > 0) {
      setError(
        `These people need a newer version of the app for a large group: ${outdated.join(', ')}.`,
      );
    } else {
      setIsBusy(true);
      attempt(
        client
          .createGroup(name, picked, isLarge)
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
        {strangers.length > 0 && (
          <p className="hint">
            Not your contacts, so somebody else has to invite them: {strangers.join(', ')}.
          </p>
        )}
        {client.offersLargeGroups && (
          <label className="toggle">
            <input
              type="checkbox"
              checked={isLarge}
              onChange={({ target }) => {
                setWantsLarge(target.checked);
                setError(null);
              }}
            />
            Allow up to {MAX_MEMBERS[2]} members
          </label>
        )}
        <p className="hint">
          {isLarge
            ? 'Everybody needs a recent version of the app. This cannot be changed later.'
            : `A group has at most ${String(max)} members, and that cannot be changed later.`}{' '}
          Everyone in the group sees all members. Each message is encrypted for every member
          separately.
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
