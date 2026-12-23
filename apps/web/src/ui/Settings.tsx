import { useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { THEMES, type Theme, applyTheme, savedTheme } from '../theme.ts';
import { Avatar } from './Avatar.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { CopyButton } from './CopyButton.tsx';
import { Icon } from './Icon.tsx';
import { HOME_LINK, useFocusIfLost } from './hooks.ts';

const THEME_NAMES: Record<Theme, string> = { system: 'Automatic', light: 'Light', dark: 'Dark' };

interface SettingsProps {
  client: ChatClient;
  onDeleteAccount: () => void;
}

export function Settings({ client, onDeleteAccount }: SettingsProps) {
  const [theme, setTheme] = useState(savedTheme);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusIfLost(heading);

  return (
    <main className="settings">
      <header className="settings-header">
        <a href={HOME_LINK} className="icon-button back">
          <Icon name="back" />
          <span className="visually-hidden">Back to the chats</span>
        </a>
        <h2 ref={heading} tabIndex={-1}>
          Settings
        </h2>
      </header>

      <section>
        <h3>Your username</h3>
        <div className="settings-account">
          <Avatar name={client.username} isLarge />
          <div>
            <p className="settings-name">{client.username}</p>
            <p className="hint">Friends can only find you by this exact name.</p>
          </div>
        </div>
        <CopyButton text={client.username} label="Copy username" />
      </section>

      <section>
        <fieldset className="themes">
          <legend>Appearance</legend>
          {THEMES.map((option) => (
            <label key={option}>
              <input
                type="radio"
                name="theme"
                checked={theme === option}
                onChange={() => {
                  setTheme(option);
                  applyTheme(option);
                }}
              />
              {THEME_NAMES[option]}
            </label>
          ))}
        </fieldset>
      </section>

      <section>
        <h3>What the encryption does not hide</h3>
        <ul className="limits">
          <li>The server sees who writes to whom, when, and how long each message is.</li>
          <li>Anyone who can use this browser can read the messages stored in it.</li>
          <li>
            The server also delivers this page. If it is hacked, the page could leak everything.
          </li>
        </ul>
        <p>
          This is an educational project and has not been audited.{' '}
          <a href="/lab.html">See the attacks in the Security Lab</a>
        </p>
      </section>

      <section>
        <h3>Delete the account</h3>
        <p>
          Your account and messages are only in this browser. <strong>There is no backup.</strong>{' '}
          Clearing the browser’s data deletes them too.
        </p>
        <button
          type="button"
          className="button is-danger"
          onClick={() => deleteDialog.current?.showModal()}
        >
          <Icon name="trash" />
          Delete account
        </button>
      </section>

      <ConfirmDialog
        dialog={deleteDialog}
        title={`Delete ${client.username} from this browser?`}
        cancel="Keep it"
        confirm="Delete keys and messages"
        onConfirm={onDeleteAccount}
      >
        <p>
          This deletes the account’s keys and all its messages. It cannot be undone. The server
          keeps the username and your public keys, so nobody can use the name again.
        </p>
      </ConfirmDialog>
    </main>
  );
}
