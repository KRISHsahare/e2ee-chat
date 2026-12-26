import { type RefObject, useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import type { Delivery, ShownMessage } from '../client/key-store.ts';
import { isIncoming } from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { SendError } from '../client/errors.ts';
import { ForwardForm } from './ForwardForm.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { formatMoment } from './format.ts';
import { excerpt } from './texts.ts';

const EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🎉', '👎'];
const DELIVERY_TEXT: Record<Delivery, string> = {
  read: 'Read by',
  delivered: 'Delivered to',
  sent: 'Sent to',
  sending: 'Waiting to be sent to',
  failed: 'Could not be sent to',
};

interface MessageActionsProps {
  client: ChatClient;
  chat: string;
  message: ShownMessage;
  /** False if nothing can be sent to this chat. */
  canSend: boolean;
  canPin: boolean;
  onReply: () => void;
  onEdit: () => void;
  onClose: () => void;
}

/** Everything that can be done with one message. Opens as soon as it is rendered. */
export function MessageActions({
  client,
  chat,
  message,
  canSend,
  canPin,
  onReply,
  onEdit,
  onClose,
}: MessageActionsProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<'choose' | 'forward' | 'delete-here' | 'delete-for-all'>(
    'choose',
  );
  const attempt = useAttempt();
  useShown(dialog);

  const { seq, status, text, sentAt, isDeleted, isPinned, reactions, deliveries, version } =
    message;
  const isOurs = !isIncoming(message);
  const hasText = !isDeleted && status !== 'unreadable' && status !== 'unsupported';
  // Without an ID, the others do not know the message yet.
  const canChange = canSend && hasText && message.id !== null && status !== 'failed';
  const ourEmoji = reactions?.[client.username]?.emoji ?? null;
  const close = () => dialog.current?.close();
  const run = (task: Promise<unknown>, done?: string) => {
    close();
    attempt(task, done);
  };

  return (
    <dialog
      ref={dialog}
      className="message-actions"
      aria-labelledby="actions-title"
      onClose={onClose}
    >
      {step === 'choose' && (
        <>
          <h2 id="actions-title">Message</h2>
          {hasText && <p className="actions-text">{excerpt(message)}</p>}
          <p className="hint">
            {isOurs ? 'You' : (message.from ?? chat)}, {formatMoment(sentAt)}
            {version !== undefined && '. Edited, and only the newest text is kept.'}
          </p>
          {deliveries && <Deliveries deliveries={deliveries} />}
          {canChange && (
            <div className="emojis" role="group" aria-label="React">
              {EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-pressed={ourEmoji === emoji}
                  onClick={() => {
                    run(client.react(chat, seq, ourEmoji === emoji ? null : emoji));
                  }}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
          <ul className="actions">
            {canChange && (
              <Action
                icon="reply"
                label="Reply"
                onClick={() => {
                  close();
                  onReply();
                }}
              />
            )}
            {canChange && isOurs && message.file?.kind !== 'voice' && (
              <Action
                icon="edit"
                label="Edit"
                onClick={() => {
                  close();
                  onEdit();
                }}
              />
            )}
            {hasText && text !== '' && (
              <Action
                icon="copy"
                label="Copy text"
                onClick={() => {
                  run(copy(text), 'Copied');
                }}
              />
            )}
            {hasText && (
              <Action
                icon="forward"
                label="Forward"
                onClick={() => {
                  setStep('forward');
                }}
              />
            )}
            {canChange && canPin && (
              <Action
                icon="pin"
                label={isPinned ? 'Unpin' : 'Pin for everyone'}
                onClick={() => {
                  run(client.pin(chat, seq, !isPinned));
                }}
              />
            )}
            {canChange && isOurs && (
              <Action
                icon="trash"
                label="Delete for everyone"
                onClick={() => {
                  setStep('delete-for-all');
                }}
              />
            )}
            <Action
              icon="trash"
              label="Delete for me"
              onClick={() => {
                setStep('delete-here');
              }}
            />
          </ul>
          <div className="dialog-actions">
            <button type="button" className="button is-quiet" onClick={close}>
              Close
            </button>
          </div>
        </>
      )}
      {step === 'forward' && <ForwardForm client={client} message={message} onDone={close} />}
      {(step === 'delete-here' || step === 'delete-for-all') && (
        <>
          <h2 id="actions-title">
            {step === 'delete-here' ? 'Delete for you?' : 'Delete for everyone?'}
          </h2>
          <p>
            {step === 'delete-here'
              ? 'This deletes the message from this browser only. It cannot be undone.'
              : 'This asks the other apps to delete the message too. Someone may have read or copied it already, and a modified app can keep it.'}
          </p>
          <div className="dialog-actions">
            <button type="button" className="button is-quiet" autoFocus onClick={close}>
              Keep message
            </button>
            <button
              type="button"
              className="button is-danger"
              onClick={() => {
                run(
                  step === 'delete-here'
                    ? client.deleteHere(chat, seq)
                    : client.deleteForAll(chat, seq),
                );
              }}
            >
              {' '}
              {step === 'delete-here' ? 'Delete for me' : 'Delete for everyone'}{' '}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch (cause) {
    throw new SendError('Copying is blocked here. Select the text instead', { cause });
  }
}

/** Opens a dialog as soon as it is rendered. */
export function useShown(dialog: RefObject<HTMLDialogElement | null>): void {
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, [dialog]);
}

function Action({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <li>
      <button
        type="button"
        className={icon === 'trash' ? 'action is-danger' : 'action'}
        onClick={onClick}
      >
        <Icon name={icon} />
        {label}
      </button>
    </li>
  );
}

/** How far a message to a group got, for each member. */
function Deliveries({ deliveries }: { deliveries: Record<string, Delivery> }) {
  const steps = Object.keys(DELIVERY_TEXT) as Delivery[];
  return (
    <ul className="hint">
      {steps.map((step) => {
        const users = Object.keys(deliveries).filter((user) => deliveries[user] === step);
        return (
          users.length > 0 && (
            <li key={step}>
              {DELIVERY_TEXT[step]} {users.join(', ')}
            </li>
          )
        );
      })}
    </ul>
  );
}
