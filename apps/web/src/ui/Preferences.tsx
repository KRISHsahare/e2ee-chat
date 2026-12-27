import { type SubmitEvent, useContext, useState } from 'react';
import { CallsContext } from './calls.ts';
import type { ChatClient } from '../client/chat-client.ts';
import { LIMITS } from '../client/content.ts';
import type { Settings } from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { canPush, turnOffPushes, turnOnPushes } from '../push.ts';
import { APP_NAME } from './Brand.tsx';
import { useStatus } from './hooks.ts';
import { startsEmpty } from './install.ts';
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

const BLOCKED = 'Your browser blocks this. Allow notifications for this page in its settings.';

function whyNoPushes({ pushKey }: ChatClient): string | undefined {
  if (pushKey === undefined) return 'You can set this once you are connected.';
  if (pushKey === null) return 'This server does not send notifications to a closed app.';
  if (canPush()) return undefined;
  return startsEmpty()
    ? 'On iPhones and iPads, this only works in an app on the Home Screen.'
    : 'This browser cannot get notifications for a closed app.';
}

/** Pushes: off until the user turns them on, because they tell a company something. */
function PushSettings(props: SectionProps) {
  const { client, settings } = props;
  useStatus(client); // Whether the server has pushes is known after the login.
  const attempt = useAttempt();
  const [problem, setProblem] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const isOn = settings.pushSince > 0;

  const turn = async (on: boolean) => {
    setIsBusy(true);
    setProblem(null);
    try {
      if (!on) await turnOffPushes(client);
      else if (!(await turnOnPushes(client))) setProblem(BLOCKED);
    } catch (error) {
      console.warn(error);
      setProblem('That did not work. Your browser or its push service refused. Try again later.');
    } finally {
      setIsBusy(false);
    }
  };

  const title = <h4>While {APP_NAME} is closed</h4>;
  const reason = whyNoPushes(client);
  if (!isOn && reason) {
    return (
      <>
        {title}
        <p className="hint">{reason}</p>
      </>
    );
  }
  return (
    <>
      {title}
      <label className="toggle">
        <input
          type="checkbox"
          checked={isOn}
          disabled={isBusy}
          onChange={({ target }) => {
            attempt(turn(target.checked));
          }}
        />
        <span>
          Also tell me when {APP_NAME} is closed
          <span className="hint">
            The notification always says the same: there may be something new. It never shows who
            wrote, or what. The company behind your browser, such as Google or Apple, learns when
            this device is told, but not why. Locking {APP_NAME} stops this until you unlock it.
          </span>
          {problem && <span className="error">{problem}</span>}
        </span>
      </label>
      {isOn && (
        <>
          <p className="hint">
            For the same things as above, and for these. Muted chats count too, because the server
            does not know them. You get one notification, and then no more until you open {APP_NAME}
            . Only calls and security warnings may repeat it.
          </p>
          <Toggle {...props} name="pushesCalls" label="Calls" />
          <Toggle
            {...props}
            name="pushesSecurity"
            label="Security warnings, such as a new device in your account"
          />
        </>
      )}
    </>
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
            {isRefused && <span className="error">{BLOCKED}</span>}
          </span>
        </label>
      )}
      <PushSettings {...props} />
      <h4>What a notification shows while {APP_NAME} is open</h4>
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
