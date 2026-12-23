import { type SubmitEvent, useRef, useState } from 'react';
import type { ChatClient, VerificationState } from '../client/chat-client.ts';
import { LIMITS } from '../client/content.ts';
import type { GroupInfo, GroupMember } from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { Avatar } from './Avatar.tsx';
import { ChatOptions } from './ChatOptions.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Icon } from './Icon.tsx';
import { PickList } from './PickList.tsx';
import { contactChoices } from './choices.ts';
import { TimerSection } from './Timer.tsx';
import { peerLink, useFocusIfLost, usePeople, useVerificationStates } from './hooks.ts';
import { countOf } from './texts.ts';

interface GroupDetailsProps {
  client: ChatClient;
  group: GroupInfo;
  /** Whether this was opened. */
  isShown: boolean;
  onDelete: () => void;
}

export function GroupDetails({ client, group, isShown, onDelete }: GroupDetailsProps) {
  const attempt = useAttempt();
  const heading = useRef<HTMLHeadingElement>(null);
  const leaveDialog = useRef<HTMLDialogElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  useFocusIfLost(heading, isShown);
  const isIn = group.status === 'joined';
  const checks = useVerificationStates(client);

  return (
    <aside className="details" aria-labelledby="details-title">
      <header className="details-header">
        <a href={peerLink(group.chat)} className="icon-button details-close">
          <Icon name="back" />
          <Icon name="close" />
          <span className="visually-hidden">Close details</span>
        </a>
        <h2 ref={heading} id="details-title" tabIndex={-1}>
          Details
        </h2>
      </header>

      <div className="details-person">
        <Avatar name={group.name} isLarge />
        {isEditing ? (
          <DescribeForm
            client={client}
            group={group}
            onDone={() => {
              setIsEditing(false);
            }}
          />
        ) : (
          <>
            <p>{group.name}</p>
            {group.about && <p className="profile">{group.about}</p>}
            {group.isAdmin && (
              <button
                type="button"
                className="button is-quiet"
                onClick={() => {
                  setIsEditing(true);
                }}
              >
                <Icon name="edit" />
                Edit group
              </button>
            )}
          </>
        )}
      </div>

      <section>
        <h3>{countOf(group.members.length, 'member')}</h3>
        <ul className="members">
          {group.members.map((member) => (
            <Member
              key={member.username}
              client={client}
              group={group}
              member={member}
              check={checks?.find((one) => one.username === member.username)}
            />
          ))}
        </ul>
        {group.isAdmin && <InviteForm client={client} group={group} />}
        <p className="hint">
          The server is not told who is in the group. Every message is encrypted for each member
          separately, and only members’ own keys can open it.
        </p>
      </section>

      {isIn && <TimerSection client={client} chat={group.chat} canChange={group.isAdmin} />}

      <ChatOptions client={client} chat={group.chat} />

      <section>
        <h3>This group</h3>
        {isIn ? (
          <button
            type="button"
            className="button is-quiet"
            onClick={() => leaveDialog.current?.showModal()}
          >
            Leave group
          </button>
        ) : (
          group.status === 'out' && (
            <button type="button" className="button is-quiet" onClick={onDelete}>
              <Icon name="trash" />
              Delete chat
            </button>
          )
        )}
      </section>
      <ConfirmDialog
        dialog={leaveDialog}
        title={`Leave ${group.name}?`}
        cancel="Stay"
        confirm="Leave"
        onConfirm={() => {
          attempt(client.leaveGroup(group.chat));
        }}
      >
        <p>
          You get no more messages, and can only return if you are invited again. If no other
          administrator is left, the member who has been here longest becomes one.
        </p>
      </ConfirmDialog>
    </aside>
  );
}

function Member({
  client,
  group: { chat, isAdmin: weAreAdmin },
  member: { username, hasJoined, isAdmin, canManage },
  check,
}: {
  client: ChatClient;
  group: GroupInfo;
  member: GroupMember;
  /** Left out while there are no keys for them. */
  check: VerificationState | undefined;
}) {
  const attempt = useAttempt();
  const dialog = useRef<HTMLDialogElement>(null);
  const isUs = username === client.username;
  const role = [
    isUs ? 'You' : '',
    isAdmin ? 'Administrator' : '',
    hasJoined ? '' : 'Invited',
    isUs ? '' : describeKeys(check),
  ].filter(Boolean);

  return (
    <li>
      <Avatar name={username} />
      <p>
        {isUs ? username : <a href={peerLink(username)}>{username}</a>}
        {role.length > 0 && <span className="hint">{role.join(', ')}</span>}
      </p>
      {weAreAdmin && !isUs && (canManage || !isAdmin) && (
        <button type="button" className="icon-button" onClick={() => dialog.current?.showModal()}>
          <Icon name="more" />
          <span className="visually-hidden">Manage {username}</span>
        </button>
      )}
      <dialog ref={dialog} aria-label={`Manage ${username}`}>
        <h2>{username}</h2>
        <ul className="actions">
          {hasJoined && (canManage || !isAdmin) && (
            <li>
              <button
                type="button"
                className="action"
                onClick={() => {
                  dialog.current?.close();
                  attempt(client.setAdmin(chat, username, !isAdmin));
                }}
              >
                <Icon name="shield" />
                {isAdmin ? 'Take away the administrator role' : 'Make an administrator'}
              </button>
            </li>
          )}
          {canManage && (
            <li>
              <button
                type="button"
                className="action"
                onClick={() => {
                  dialog.current?.close();
                  attempt(client.removeMember(chat, username));
                }}
              >
                <Icon name="block" />
                {hasJoined ? 'Remove from the group' : 'Take back the invitation'}
              </button>
            </li>
          )}
        </ul>
        <p className="hint">
          Whoever is removed gets nothing that is written later. They keep what they already have.
        </p>
        <div className="dialog-actions">
          <button type="button" className="button is-quiet" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
      </dialog>
    </li>
  );
}

/** The server hands out the keys, so each member has to be compared for itself. */
function describeKeys(check: VerificationState | undefined): string {
  if (!check) return 'No keys yet';
  if (check.state === 'changed') return 'Keys changed, gets nothing until you accept them';
  return check.state === 'verified' ? 'Keys compared' : 'Keys not compared';
}

function InviteForm({ client, group }: { client: ChatClient; group: GroupInfo }) {
  const attempt = useAttempt();
  const people = usePeople(client);
  const dialog = useRef<HTMLDialogElement>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const members = new Set(group.members.map(({ username }) => username));

  return (
    <>
      <button
        type="button"
        className="button is-quiet"
        onClick={() => {
          setPicked([]);
          dialog.current?.showModal();
        }}
      >
        <Icon name="group" />
        Invite contacts
      </button>
      <dialog ref={dialog} aria-label="Invite contacts">
        <h2>Invite to {group.name}</h2>
        <PickList
          legend="Contacts"
          choices={contactChoices(people).filter(({ key }) => !members.has(key))}
          picked={picked}
          empty="All your contacts are in the group already."
          onPick={setPicked}
        />
        <p className="hint">They see the name and the members, but no earlier messages.</p>
        <div className="dialog-actions">
          <button type="button" className="button is-quiet" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button
            type="button"
            className="button"
            disabled={picked.length === 0}
            onClick={() => {
              dialog.current?.close();
              attempt(client.invite(group.chat, picked));
            }}
          >
            Invite
          </button>
        </div>
      </dialog>
    </>
  );
}

function DescribeForm({
  client,
  group,
  onDone,
}: {
  client: ChatClient;
  group: GroupInfo;
  onDone: () => void;
}) {
  const attempt = useAttempt();
  const [name, setName] = useState(group.name);
  const [about, setAbout] = useState(group.about);
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (name.trim() === '') return;
    attempt(client.describeGroup(group.chat, name, about).then(onDone));
  };

  return (
    <form className="form" onSubmit={submit}>
      <label htmlFor="group-name">Group name</label>
      <input
        id="group-name"
        value={name}
        maxLength={LIMITS.name}
        required
        onChange={({ target }) => {
          setName(target.value);
        }}
      />
      <label htmlFor="group-about">Description</label>
      <input
        id="group-about"
        value={about}
        maxLength={LIMITS.about}
        onChange={({ target }) => {
          setAbout(target.value);
        }}
      />
      <div className="button-row">
        <button type="submit" className="button">
          Save
        </button>
        <button type="button" className="button is-quiet" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
