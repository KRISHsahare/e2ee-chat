import { GROUPS_ELSEWHERE, countOf } from './texts.ts';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import type { GroupInfo } from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { isFocusLost } from './hooks.ts';

/** A question or a fact about the chat, above or instead of the message box. */
function Bar({ title, children, actions }: BarProps) {
  // It disappears with the button that was pressed. On touch screens the message box would open the
  // keyboard, so there the name of the chat gets the focus.
  useEffect(
    () => () => {
      if (!isFocusLost()) return;
      const next = matchMedia('(pointer: fine)').matches
        ? '#message'
        : '.conversation-title > [tabindex]';
      document.querySelector<HTMLElement>(next)?.focus();
    },
    [],
  );
  return (
    <section className="chat-bar">
      <h3>{title}</h3>
      <p>{children}</p>
      {actions && <div className="chat-bar-actions">{actions}</div>}
    </section>
  );
}

interface BarProps {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}

interface RequestBarProps {
  client: ChatClient;
  peer: string;
  onDecline: () => void;
}

/** Someone wrote whom we do not know yet. */
export function RequestBar({ client, peer, onDecline }: RequestBarProps) {
  const attempt = useAttempt();
  const blockDialog = useRef<HTMLDialogElement>(null);
  const declineDialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <Bar
        title={`${peer} wants to contact you`}
        actions={
          <>
            <button
              type="button"
              className="button"
              onClick={() => {
                attempt(client.addContact(peer));
              }}
            >
              Accept
            </button>
            <button
              type="button"
              className="button is-quiet"
              onClick={() => declineDialog.current?.showModal()}
            >
              Decline
            </button>
            <button
              type="button"
              className="button is-quiet"
              onClick={() => blockDialog.current?.showModal()}
            >
              Block
            </button>
          </>
        }
      >
        Until you accept or answer, {peer} does not learn your name or whether you read this.
      </Bar>
      <BlockDialog client={client} peer={peer} dialog={blockDialog} />
      <DeclineDialog peer={peer} dialog={declineDialog} onDecline={onDecline} />
    </>
  );
}

export function DeclineDialog({
  peer,
  dialog,
  onDecline,
}: {
  peer: string;
  dialog: React.RefObject<HTMLDialogElement | null>;
  onDecline: () => void;
}) {
  return (
    <ConfirmDialog
      dialog={dialog}
      title={`Decline the request from ${peer}?`}
      cancel="Keep the request"
      confirm="Decline and delete"
      onConfirm={onDecline}
    >
      <p>
        This deletes what {peer} wrote, and it cannot be undone. They are not told. You only hear
        from them again if you write to them.
      </p>
    </ConfirmDialog>
  );
}

export function BlockDialog({
  client,
  peer,
  dialog,
}: {
  client: ChatClient;
  peer: string;
  dialog: React.RefObject<HTMLDialogElement | null>;
}) {
  const attempt = useAttempt();
  return (
    <ConfirmDialog
      dialog={dialog}
      title={`Block ${peer}?`}
      cancel="Do not block"
      confirm="Block"
      onConfirm={() => {
        attempt(client.setBlocked(peer, true));
      }}
    >
      <p>
        The server then refuses messages between you, in both directions. It has to know about the
        block for that. {peer} can notice it, because messages to you fail. In groups you share, you
        do not see each other’s messages.
      </p>
    </ConfirmDialog>
  );
}

export function BlockedBar({
  client,
  peer,
  isPending,
}: {
  client: ChatClient;
  peer: string;
  /** The server does not know about it yet, so it still passes messages on. */
  isPending: boolean;
}) {
  const attempt = useAttempt();
  return (
    <Bar
      title={`You blocked ${peer}`}
      actions={
        <button
          type="button"
          className="button is-quiet"
          onClick={() => {
            attempt(client.setBlocked(peer, false));
          }}
        >
          Unblock
        </button>
      }
    >
      {isPending
        ? 'You see nothing from them any more. The server learns about this as soon as you are online.'
        : 'You cannot write to each other.'}
    </Bar>
  );
}

/** For groups that we were invited to or are no longer in. */
export function GroupBar({ client, group }: { client: ChatClient; group: GroupInfo }) {
  const attempt = useAttempt();
  const [task, setTask] = useState<'join' | 'decline' | null>(null);
  const run = (next: 'join' | 'decline') => () => {
    if (task) return; // A second press would ask for something that is done already.
    setTask(next);
    const done = next === 'join' ? client.joinGroup(group.chat) : client.leaveGroup(group.chat);
    attempt(
      done.finally(() => {
        setTask(null);
      }),
    );
  };
  if (group.isRestored) {
    return (
      <Bar title="This group comes from a backup">
        You can only read it. To write in the group again, delete this copy first, and then ask a
        member to invite you.
      </Bar>
    );
  }
  if (group.status === 'out') {
    return (
      <Bar title="You are no longer in this group">
        You can still read the messages from before, and delete the chat in the details.
      </Bar>
    );
  }
  const members = group.members
    .filter(({ hasJoined }) => hasJoined)
    .map(({ username }) => username);
  if (client.isLinked) {
    return (
      <Bar title={`${group.invitedBy} invited you to this group`}>
        Accept or decline on your first device. {GROUPS_ELSEWHERE}
      </Bar>
    );
  }
  return (
    <Bar
      title={`${group.invitedBy} invited you to this group`}
      actions={
        <>
          <button
            type="button"
            className="button"
            aria-disabled={task !== null}
            onClick={run('join')}
          >
            {task === 'join' ? 'Joining' : 'Join'}
          </button>
          <button
            type="button"
            className="button is-quiet"
            aria-disabled={task !== null}
            onClick={run('decline')}
          >
            {task === 'decline' ? 'Declining' : 'Decline'}
          </button>
        </>
      }
    >
      {countOf(members.length, 'member')}: {members.join(', ')}. They will be able to write to you
      here, and see that you joined. If you decline, they learn that too.
    </Bar>
  );
}
