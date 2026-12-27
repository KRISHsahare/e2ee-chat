import { type SubmitEvent, useRef, useState } from 'react';
import type { ChatClient, VerificationState } from '../client/chat-client.ts';
import { LIMITS } from '../client/content.ts';
import { MAX_MEMBERS } from '../client/groups.ts';
import type { GroupInfo, GroupMember } from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { Avatar } from './Avatar.tsx';
import { ChatOptions } from './ChatOptions.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Icon } from './Icon.tsx';
import { PickList } from './PickList.tsx';
import { contactChoices } from './choices.ts';
import { TimerSection } from './Timer.tsx';
import {
  largerGroupLink,
  peerLink,
  useFocusIfLost,
  usePeople,
  useVerificationStates,
} from './hooks.ts';
import { GROUPS_ELSEWHERE, countOf } from './texts.ts';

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
  const isManager = group.isAdmin && !client.isLinked;
  const checks = useVerificationStates(client);
  const joined = group.members.filter(({ hasJoined }) => hasJoined);
  const invited = group.members.filter(({ hasJoined }) => !hasJoined);
  const members = (shown: GroupMember[]) => (
    <ul className="members">
      {shown.map((member) => (
        <Member
          key={member.username}
          client={client}
          group={group}
          member={member}
          check={checks?.find((one) => one.username === member.username)}
        />
      ))}
    </ul>
  );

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
        <Avatar name={group.name} isLarge isGroup />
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
            {isManager && (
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
        {members(joined)}
        {invited.length > 0 && (
          <>
            <h4>Invited, not in the group yet</h4>
            {members(invited)}
          </>
        )}
        {isManager && <InviteForm client={client} group={group} />}
        {isManager && client.offersLargeGroups && group.maxMembers < MAX_MEMBERS[2] && (
          <p className="hint">
            This group can have {group.maxMembers} members.{' '}
            <a href={largerGroupLink(group.chat)}>Start a larger one with these people</a>
          </p>
        )}
        <p className="hint">
          The server is not told who is in the group. Every message is encrypted for each member
          separately, and only members’ own keys can open it.
        </p>
      </section>

      {isIn && <TimerSection client={client} chat={group.chat} canChange={isManager} />}

      <ChatOptions client={client} chat={group.chat} />

      <section>
        <h3>This group</h3>
        {isIn && client.isLinked ? (
          <p>{GROUPS_ELSEWHERE}</p>
        ) : isIn ? (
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
  const removeDialog = useRef<HTMLDialogElement>(null);
  const isUs = username === client.username;
  const isManager = weAreAdmin && !client.isLinked;

  return (
    <li>
      <Avatar name={username} />
      <p>
        {isUs ? username : <a href={peerLink(username)}>{username}</a>}
        {isAdmin && <span className="badge">Administrator</span>}
        <span className="hint">{isUs ? 'You' : describeKeys(check)}</span>
      </p>
      {isManager && !isUs && (canManage || !isAdmin) && (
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
                {isAdmin ? 'Remove as administrator' : 'Make an administrator'}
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
                  removeDialog.current?.showModal();
                }}
              >
                <Icon name="block" />
                {hasJoined ? 'Remove from the group' : 'Cancel the invitation'}
              </button>
            </li>
          )}
        </ul>
        <div className="dialog-actions">
          <button type="button" className="button is-quiet" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
      </dialog>
      <ConfirmDialog
        dialog={removeDialog}
        title={hasJoined ? `Remove ${username} from the group?` : `Take back the invitation?`}
        cancel={hasJoined ? 'Keep member' : 'Keep invitation'}
        confirm={hasJoined ? 'Remove member' : 'Take it back'}
        onConfirm={() => {
          attempt(client.removeMember(chat, username));
        }}
      >
        <p>
          {hasJoined
            ? `${username} gets nothing that is written later, and keeps what they already have. They can be invited again.`
            : `${username} can no longer join, unless you invite them again.`}
        </p>
      </ConfirmDialog>
    </li>
  );
}

/** The server hands out the keys, so each member has to be compared for itself. */
function describeKeys(check: VerificationState | undefined): string {
  if (!check) return 'No keys yet';
  if (check.state === 'changed') return 'Keys changed. Gets no messages until you accept them';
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
            Invite{picked.length > 0 && ` ${String(picked.length)}`}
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
  const [error, setError] = useState('');
  const nameField = useRef<HTMLInputElement>(null);
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (name.trim() === '') {
      setError('Give the group a name.');
      nameField.current?.focus();
      return;
    }
    attempt(client.describeGroup(group.chat, name, about).then(onDone));
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <label htmlFor="group-name">Group name</label>
      <input
        ref={nameField}
        id="group-name"
        value={name}
        maxLength={LIMITS.name}
        aria-describedby="group-name-error"
        aria-invalid={error !== ''}
        onChange={({ target }) => {
          setName(target.value);
          setError('');
        }}
      />
      <p id="group-name-error" className="error" role="alert">
        {error}
      </p>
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
