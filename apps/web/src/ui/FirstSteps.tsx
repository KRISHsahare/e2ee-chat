import { type ReactNode, useId } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { Icon } from './Icon.tsx';
import {
  BACKUP_LINK,
  PASSPHRASE_LINK,
  detailsLink,
  useHasPassphrase,
  useSecurityEvents,
  useVerificationStates,
} from './hooks.ts';
import { lastBackup } from './security-report.ts';

interface FirstStepsProps {
  client: ChatClient;
  hasChats: boolean;
  onFind: () => void;
  /** In the list of chats of a phone. Only one line as soon as there are chats. */
  isFolding?: boolean;
}

/** What a new account still needs. Read from the real state, and gone when all of it is done. */
export function FirstSteps({ client, hasChats, onFind, isFolding = false }: FirstStepsProps) {
  const titleId = useId();
  const hasPassphrase = useHasPassphrase(client);
  const contacts = useVerificationStates(client);
  const events = useSecurityEvents(client);
  if (!contacts || !events) return null;

  const uncompared = contacts.find(({ state }) => state === 'not-verified');
  const steps: { title: string; text: string; isDone: boolean; action?: ReactNode }[] = [
    {
      title: 'Find a friend',
      text: 'You need their exact username.',
      isDone: hasChats,
      action: (
        <button type="button" className="button is-quiet" onClick={onFind}>
          Find someone
        </button>
      ),
    },
    {
      title: 'Set a passphrase',
      text: 'It encrypts what this browser stores.',
      isDone: hasPassphrase,
      action: (
        <a className="button is-quiet" href={PASSPHRASE_LINK}>
          Set it
        </a>
      ),
    },
    {
      title: 'Compare a safety number',
      text: 'It shows that nobody swapped your keys.',
      isDone: contacts.some(({ state }) => state === 'verified'),
      action: uncompared && (
        <a className="button is-quiet" href={detailsLink(uncompared.username)}>
          Compare
        </a>
      ),
    },
    {
      title: 'Make a backup',
      text: 'Your chats are only in this browser.',
      isDone: lastBackup(events) !== null,
      action: (
        <a className="button is-quiet" href={BACKUP_LINK}>
          Make one
        </a>
      ),
    },
  ];
  const done = steps.filter(({ isDone }) => isDone).length;
  if (done === steps.length) return null;

  const list = (
    <ul>
      {steps.map(({ title, text, isDone, action }) => (
        <li key={title} className={isDone ? 'is-done' : undefined}>
          <span className="step-mark">
            {isDone && <Icon name="check" />}
            {isDone && <span className="visually-hidden">Done:</span>}
          </span>
          <p>
            <strong>{title}</strong>
            <span className="hint">{text}</span>
          </p>
          {!isDone && action}
        </li>
      ))}
    </ul>
  );
  if (isFolding) {
    return (
      <section className="first-steps is-folding" aria-label="First steps">
        <details open={!hasChats}>
          <summary>
            First steps ({done} of {steps.length} done)
          </summary>
          {list}
        </details>
      </section>
    );
  }
  return (
    <section className="first-steps" aria-labelledby={titleId}>
      <h3 id={titleId}>First steps</h3>
      {list}
    </section>
  );
}
