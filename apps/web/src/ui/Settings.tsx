import { useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { THEMES, type Theme, applyTheme, savedTheme } from '../theme.ts';
import { Avatar } from './Avatar.tsx';
import { CopyButton } from './CopyButton.tsx';
import { DeleteAccount } from './DeleteAccount.tsx';
import { Icon } from './Icon.tsx';
import { InstallSettings } from './InstallSettings.tsx';
import { PageHeader } from './PageHeader.tsx';
import { NotificationSettings, PrivacySettings, ProfileSettings } from './Preferences.tsx';
import { useStorage } from './storage.ts';
import { describeSize } from './texts.ts';
import { APP_NAME } from './Brand.tsx';
import {
  PREFERENCES_LINK,
  PRIVACY_LINK,
  SETTINGS_LINK,
  type SettingsView,
  SECURITY_LINK,
  useHasPassphrase,
  useSettings,
} from './hooks.ts';

const THEME_NAMES: Record<Theme, string> = { system: 'Automatic', light: 'Light', dark: 'Dark' };

const VIEWS = [
  ['account', 'Account', SETTINGS_LINK],
  ['preferences', 'Preferences', PREFERENCES_LINK],
  ['privacy', 'Privacy', PRIVACY_LINK],
] as const satisfies [SettingsView, string, string][];

interface SettingsProps {
  client: ChatClient;
  view: SettingsView;
  onDeleteAccount: () => void;
}

export function Settings({ client, view, onDeleteAccount }: SettingsProps) {
  const settings = useSettings(client);
  const hasPassphrase = useHasPassphrase(client);
  const storage = useStorage();
  const [theme, setTheme] = useState(savedTheme);
  const deleteDialog = useRef<HTMLDialogElement>(null);

  return (
    <main className="settings">
      <PageHeader title="Settings" views={VIEWS} view={view} />
      {view === 'account' && (
        <>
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
          {settings && <ProfileSettings client={client} settings={settings} />}
          <section className="last-section">
            <h3>{client.isLinked ? 'Stop using this browser' : 'Delete the account'}</h3>
            {client.isLinked ? (
              <p>
                This is a linked device. You can delete what it has. Only your first device can
                delete the account.
              </p>
            ) : (
              <p>
                Your account’s keys are only in this browser. Clearing the browser’s data deletes
                them and your messages. A backup saves the chats, but{' '}
                <strong>it does not save the account</strong>.
              </p>
            )}
            <button
              type="button"
              className="button is-danger"
              onClick={() => deleteDialog.current?.showModal()}
            >
              <Icon name="trash" />
              {client.isLinked ? 'Stop using this browser' : 'Delete account'}
            </button>
          </section>
        </>
      )}
      {view === 'preferences' && (
        <>
          <section>
            <h3 id="theme-title">Appearance</h3>
            <fieldset className="themes" aria-labelledby="theme-title">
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
            <p className="hint">
              Automatic follows your system. The choice is kept in this browser.
            </p>
          </section>
          {settings && <NotificationSettings client={client} settings={settings} />}
          <InstallSettings hasPassphrase={hasPassphrase} />
        </>
      )}
      {view === 'privacy' && (
        <>
          {settings && <PrivacySettings client={client} settings={settings} />}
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
          {storage && (
            <section>
              <h3>Storage</h3>
              <p>
                {APP_NAME} uses about {describeSize(storage.usage)} in this browser.{' '}
                {storage.isKept
                  ? 'The browser agreed to keep it, even if space runs low.'
                  : 'If space runs low, the browser may delete it, together with your keys.'}
              </p>
            </section>
          )}
          <section>
            <h3>What the encryption does not hide</h3>
            <ul className="limits">
              <li>
                The server sees who writes to whom, when, and roughly how long each message is.
              </li>
              <li>It sees roughly how large each file is, who sent it, and who fetches it.</li>
              {client.pushKey && (
                <li>
                  With what you send, this server learns whether it is a message, a group message, a
                  contact request or a call, so that it can wake a closed app. It never learns what
                  is in it.
                </li>
              )}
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
        </>
      )}

      <DeleteAccount client={client} dialog={deleteDialog} onDelete={onDeleteAccount} />
    </main>
  );
}
