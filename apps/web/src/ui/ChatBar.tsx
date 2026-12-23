import { type ReactNode, useRef } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import type { GroupInfo } from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

/** A question or a fact about the chat, above or instead of the message box. */
function Bar({ title, children, actions }: BarProps) {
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
            <button type="button" className="button is-quiet" onClick={onDecline}>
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
    </>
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

export function BlockedBar({ client, peer }: { client: ChatClient; peer: string }) {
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
      You cannot write to each other.
    </Bar>
  );
}

/** For groups that we were invited to or are no longer in. */
export function GroupBar({ client, group }: { client: ChatClient; group: GroupInfo }) {
  const attempt = useAttempt();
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
  return (
    <Bar
      title={`${group.invitedBy} invited you to this group`}
      actions={
        <>
          <button
            type="button"
            className="button"
            onClick={() => {
              attempt(client.joinGroup(group.chat));
            }}
          >
            Join
          </button>
          <button
            type="button"
            className="button is-quiet"
            onClick={() => {
              attempt(client.leaveGroup(group.chat));
            }}
          >
            Decline
          </button>
        </>
      }
    >
      In it: {members.join(', ')}. They will be able to write to you here.
    </Bar>
  );
}
