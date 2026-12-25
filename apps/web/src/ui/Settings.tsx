import { useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { THEMES, type Theme, applyTheme, savedTheme } from '../theme.ts';
import { Avatar } from './Avatar.tsx';
import { CopyButton } from './CopyButton.tsx';
import { DeleteAccount } from './DeleteAccount.tsx';
import { Icon } from './Icon.tsx';
import { NotificationSettings, PrivacySettings, ProfileSettings } from './Preferences.tsx';
import {
  HOME_LINK,
  SECURITY_LINK,
  useFocusIfLost,
  useHasPassphrase,
  useSettings,
} from './hooks.ts';

const THEME_NAMES: Record<Theme, string> = { system: 'Automatic', light: 'Light', dark: 'Dark' };

interface SettingsProps {
  client: ChatClient;
  onDeleteAccount: () => void;
}

export function Settings({ client, onDeleteAccount }: SettingsProps) {
  const settings = useSettings(client);
  const hasPassphrase = useHasPassphrase(client);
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
        <h3>Security</h3>
        <p>
          {hasPassphrase
            ? 'Your data in this browser is encrypted with a passphrase.'
            : 'Your data in this browser is not encrypted yet.'}{' '}
          Passphrase, backup, logins and what happened to your keys are on their own page.
        </p>
        <a href={SECURITY_LINK} className="button is-quiet">
          <Icon name="shield" />
          Open security
        </a>
      </section>

      {settings && (
        <>
          <ProfileSettings client={client} settings={settings} />
          <PrivacySettings client={client} settings={settings} />
          <NotificationSettings client={client} settings={settings} />
        </>
      )}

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
          <li>It sees roughly how large each file is, who sent it, and who fetches it.</li>
          <li>If you show when you are online, it can tell whose chat you have open.</li>
          <li>It can guess who is in a group, because their messages come at the same time.</li>
          <li>It knows whom you have blocked, because it refuses their messages.</li>
          <li>
            Anyone who can use this browser can read the messages stored in it, unless you set a
            passphrase and the app is locked.
          </li>
          <li>
            The server also delivers this page. If it is hacked, the page could leak everything.
          </li>
        </ul>
        <p>
          This is an educational project and has not been audited.{' '}
          <a href="/lab.html">See the attacks in the Security Lab</a>
        </p>
      </section>

      <section className="last-section">
        <h3>Delete the account</h3>
        <p>
          Your account and messages are only in this browser. Clearing the browser’s data deletes
          them too. A backup saves the chats, but <strong>nothing saves the account</strong>.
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

      <DeleteAccount client={client} dialog={deleteDialog} onDelete={onDeleteAccount} />
    </main>
  );
}
