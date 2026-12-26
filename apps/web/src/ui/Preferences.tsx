import { type SubmitEvent, useContext, useState } from 'react';
import { CallsContext } from './calls.ts';
import type { ChatClient } from '../client/chat-client.ts';
import { LIMITS } from '../client/content.ts';
import type { Settings } from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { hasSystemNotices } from './Notices.tsx';

type Switch = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

interface SectionProps {
  client: ChatClient;
  settings: Settings;
}

export function ProfileSettings({ client, settings }: SectionProps) {
  const attempt = useAttempt();
  const [name, setName] = useState(settings.name);
  const [about, setAbout] = useState(settings.about);
  const [isSaved, setIsSaved] = useState(false);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    attempt(
      client.changeSettings({ name, about }).then(() => {
        setIsSaved(true);
      }),
    );
  };
  const edit = (set: (value: string) => void) => (event: React.ChangeEvent<HTMLInputElement>) => {
    set(event.target.value);
    setIsSaved(false);
  };

  return (
    <section>
      <h3>Your profile</h3>
      <p className="hint" id="profile-hint">
        Encrypted and sent to your contacts only. The server never sees it.
      </p>
      <form className="form" onSubmit={submit}>
        <label htmlFor="profile-name">Name</label>
        <input
          id="profile-name"
          value={name}
          maxLength={LIMITS.name}
          autoComplete="off"
          aria-describedby="profile-hint"
          onChange={edit(setName)}
        />
        <label htmlFor="profile-about">About you</label>
        <input
          id="profile-about"
          value={about}
          maxLength={LIMITS.about}
          autoComplete="off"
          onChange={edit(setAbout)}
        />
        <div className="button-row">
          <button type="submit" className="button">
            Save profile
          </button>
          <span className="hint" aria-live="polite">
            {isSaved && 'Saved'}
          </span>
        </div>
      </form>
    </section>
  );
}

export function PrivacySettings(props: SectionProps) {
  const canCall = useContext(CallsContext) !== null;
  return (
    <section className="panel">
      <h3>Privacy</h3>
      <Toggle {...props} name="showsPreviews" label="Show the newest message in the list of chats">
        Turn it off if others can see your screen.
      </Toggle>
      <Toggle {...props} name="sendsRead" label="Tell contacts and groups what I have read" />
      <Toggle {...props} name="sendsTyping" label="Show contacts when I am writing">
        This goes through the server without a text, so the server also learns that you are writing.
      </Toggle>
      <Toggle {...props} name="showsOnline" label="Show contacts when I am online">
        You only see who is online if you show it too. The server learns whose chat you have open.
      </Toggle>
      {canCall && (
        <p className="hint">
          Calls are encrypted from your browser to theirs and never recorded by the app. They go
          through a relay, so your contact does not see your network address. The relay sees both
          addresses, and when and how much you talk. The line about a call stays on this device.
        </p>
      )}
      <p className="hint">
        The app always confirms that a message arrived. You cannot turn this off.
      </p>
    </section>
  );
}

export function NotificationSettings(props: SectionProps) {
  const { client, settings } = props;
  const attempt = useAttempt();
  const [isRefused, setIsRefused] = useState(false);

  const allowSystem = async (isOn: boolean) => {
    const answer = isOn ? await Notification.requestPermission() : 'granted';
    setIsRefused(answer !== 'granted');
    await client.changeSettings({ usesSystem: isOn && answer === 'granted' });
  };

  return (
    <section>
      <h3>Notifications</h3>
      <p className="hint">Only while this page is open. There is no push service.</p>
      <h4>Tell me about</h4>
      <Toggle {...props} name="notifiesMessages" label="Direct messages" />
      <Toggle {...props} name="notifiesGroups" label="Groups and invitations" />
      <Toggle {...props} name="notifiesRequests" label="Contact requests" />
      {hasSystemNotices() && (
        <label className="toggle">
          <input
            type="checkbox"
            checked={settings.usesSystem}
            onChange={({ target }) => {
              attempt(allowSystem(target.checked));
            }}
          />
          <span>
            Show them outside the browser too, while I use another window
            {isRefused && (
              <span className="error">
                Your browser blocks this. Allow notifications for this page in its settings.
              </span>
            )}
          </span>
        </label>
      )}
      <h4>What a notification shows</h4>
      <Toggle {...props} name="showsName" label="Show who wrote">
        Without this, a notification only says that there is something new.
      </Toggle>
      <Toggle {...props} name="showsText" label="Show the text of messages">
        Anyone who sees your screen can read it, and your system may keep it. Never shown for
        messages that disappear, or without the name.
      </Toggle>
    </section>
  );
}

function Toggle({
  client,
  settings,
  name,
  label,
  children,
}: SectionProps & { name: Switch; label: string; children?: React.ReactNode }) {
  const attempt = useAttempt();
  return (
    <label className="toggle">
      <input
        type="checkbox"
        checked={settings[name]}
        onChange={({ target }) => {
          attempt(client.changeSettings({ [name]: target.checked }));
        }}
      />
      <span>
        {label}
        {children && <span className="hint">{children}</span>}
      </span>
    </label>
  );
}
