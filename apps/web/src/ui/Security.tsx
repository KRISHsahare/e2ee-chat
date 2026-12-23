import { useEffect, useRef, useState } from 'react';
import type { ChatClient, VerificationState } from '../client/chat-client.ts';
import { IMPORTANT_EVENTS, type SecurityEvent } from '../client/key-store.ts';
import type { Login } from '../client/api.ts';
import { useAttempt } from './attempt.ts';
import { Avatar } from './Avatar.tsx';
import { Backup } from './Backup.tsx';
import { Icon } from './Icon.tsx';
import { PassphraseSettings } from './PassphraseSettings.tsx';
import { formatMoment } from './format.ts';
import {
  HOME_LINK,
  SETTINGS_LINK,
  detailsLink,
  useFocusIfLost,
  useKeyState,
  useSecurityEvents,
  useSettings,
  useStatus,
  useVerificationStates,
} from './hooks.ts';
import { countOf, describeSecurityEvent } from './texts.ts';

const SHOWN_EVENTS = 5;

interface SecurityProps {
  client: ChatClient;
  onLock: () => void;
}

/** What the user can check and decide. It gives no score, because no number could be honest. */
export function Security({ client, onLock }: SecurityProps) {
  const settings = useSettings(client);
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
          Security
        </h2>
      </header>
      <Events client={client} />
      {settings && <PassphraseSettings client={client} settings={settings} onLock={onLock} />}
      <Verification client={client} />
      <Logins client={client} />
      <Keys client={client} />
      <Backup client={client} />
      <section>
        <p className="hint">
          This is an educational project and has not been audited. What the encryption cannot hide
          is listed <a href={SETTINGS_LINK}>in the settings</a>.
        </p>
      </section>
    </main>
  );
}

function Events({ client }: { client: ChatClient }) {
  const attempt = useAttempt();
  const events = useSecurityEvents(client);
  const [showsAll, setShowsAll] = useState(false);
  /** Seen now, but still marked as new until the user leaves. */
  const [fresh, setFresh] = useState<ReadonlySet<number>>(new Set());
  const unseen = events?.filter(({ seq, isSeen }) => !isSeen && !fresh.has(seq)) ?? [];
  if (unseen.length > 0) setFresh(new Set([...fresh, ...unseen.map(({ seq }) => seq)]));

  useEffect(() => {
    const markSeen = () => {
      if (document.visibilityState !== 'visible') return;
      if (events?.some(({ isSeen }) => !isSeen)) attempt(client.markEventsSeen());
    };
    markSeen();
    document.addEventListener('visibilitychange', markSeen);
    return () => {
      document.removeEventListener('visibilitychange', markSeen);
    };
  }, [attempt, client, events]);

  const shown = showsAll ? events : events?.slice(0, SHOWN_EVENTS);
  return (
    <section aria-labelledby="events-title">
      <h3 id="events-title">What happened</h3>
      {events?.length === 0 && (
        <p>Nothing yet. Changed keys, missing messages and unknown logins are listed here.</p>
      )}
      {shown && shown.length > 0 && (
        <ul className="security-events">
          {shown.map((event) => (
            <EventItem key={event.seq} event={event} isNew={fresh.has(event.seq)} />
          ))}
        </ul>
      )}
      {!showsAll && (events?.length ?? 0) > SHOWN_EVENTS && (
        <button
          type="button"
          className="button is-quiet"
          onClick={() => {
            setShowsAll(true);
          }}
        >
          Show all {events?.length}
        </button>
      )}
      <p className="hint">
        This list is only in this browser. Someone who can use it unlocked could also change it.
      </p>
    </section>
  );
}

function EventItem({ event, isNew }: { event: SecurityEvent; isNew: boolean }) {
  const { title, text } = describeSecurityEvent(event);
  const isImportant = IMPORTANT_EVENTS.includes(event.kind);
  return (
    <li className={isImportant ? 'is-important' : ''}>
      <Icon name={isImportant ? 'shieldAlert' : 'shield'} />
      <div>
        <p>
          <strong>{title}</strong>
          {isNew && <span className="new-mark">New</span>}
        </p>
        <p>{text}</p>
        <p className="hint">
          <time dateTime={new Date(event.at).toISOString()}>{formatMoment(event.at)}</time>
          {event.user !== undefined && (
            <>
              {' '}
              <a href={detailsLink(event.user)}>Open {event.user}</a>
            </>
          )}
        </p>
      </div>
    </li>
  );
}

const STATES = [
  ['changed', 'Changed. Nothing is sent until you accept them'],
  ['not-verified', 'Not compared yet'],
  ['verified', 'Compared by you'],
] as const satisfies [VerificationState['state'], string][];

function Verification({ client }: { client: ChatClient }) {
  const contacts = useVerificationStates(client);
  return (
    <section aria-labelledby="verification-title">
      <h3 id="verification-title">Your contacts’ keys</h3>
      <p>
        The server hands out the keys, so it could hand out false ones. Compare safety numbers to be
        sure that yours are real.
      </p>
      {contacts?.length === 0 && <p className="hint">You have not exchanged messages yet.</p>}
      {STATES.map(([state, title]) => {
        const having = contacts?.filter((contact) => contact.state === state) ?? [];
        if (having.length === 0) return null;
        return (
          <div key={state} className="people-group">
            <h4>{title}</h4>
            <ul className="members">
              {having.map(({ username, verifiedAt }) => (
                <li key={username}>
                  <Avatar name={username} />
                  <p>
                    <a href={detailsLink(username)}>{username}</a>
                    {verifiedAt !== null && (
                      <span className="hint">{formatMoment(verifiedAt)}</span>
                    )}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function Logins({ client }: { client: ChatClient }) {
  const attempt = useAttempt();
  const status = useStatus(client);
  const [logins, setLogins] = useState<Login[] | null>();
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    if (status !== 'online') return;
    let isCurrent = true;
    client.logins().then(
      (loaded) => {
        if (isCurrent) setLogins(loaded);
      },
      () => {
        if (isCurrent) setLogins(null);
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [client, status, turn]);

  const reload = () => {
    setTurn((last) => last + 1);
  };
  const end = (id?: string) => () => {
    attempt(client.endLogin(id).finally(reload));
  };
  const others = logins?.filter(({ isCurrent }) => !isCurrent) ?? [];

  return (
    <section aria-labelledby="logins-title">
      <h3 id="logins-title">Logins</h3>
      <p>
        Your account lives only in this browser, so there should be one login. Another one can be
        yours from before a crash. If it is connected now, someone may have copied your keys: then
        end it, delete this account and create a new one.
      </p>
      {status !== 'online' && !logins && <p className="hint">You see them when you are online.</p>}
      {logins === null && <p className="error">The server did not answer.</p>}
      {logins && (
        <ul className="logins">
          {logins.map(({ id, isCurrent, isConnected, createdAt, lastUsedAt }) => (
            <li key={id}>
              <p>
                <strong>{isCurrent ? 'This browser' : 'Another login'}</strong>
                <span className="hint">
                  Since {formatMoment(createdAt)}.{' '}
                  {isConnected ? 'Connected now' : `Last used ${formatMoment(lastUsedAt)}`}
                </span>
              </p>
              {!isCurrent && (
                <button type="button" className="button is-quiet" onClick={end(id)}>
                  End
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="button-row">
        {others.length > 1 && (
          <button type="button" className="button is-quiet" onClick={end()}>
            End all others
          </button>
        )}
        <button
          type="button"
          className="button is-quiet"
          disabled={status !== 'online'}
          onClick={reload}
        >
          Check again
        </button>
      </div>
      <p className="hint">The server makes this list. A dishonest one could leave something out.</p>
    </section>
  );
}

function Keys({ client }: { client: ChatClient }) {
  const keys = useKeyState(client);
  if (!keys) return null;
  const { signedPrekeyCreatedAt, previousPrekeys, oneTimePrekeysOnServer, onServer } = keys;
  return (
    <section aria-labelledby="keys-title">
      <h3 id="keys-title">Your keys</h3>
      <p>They look after themselves. Old ones are deleted, so that nobody can use them later.</p>
      <dl className="facts">
        <dt>On the server</dt>
        <dd>
          {onServer === null
            ? 'Not checked yet.'
            : onServer.isOurs
              ? `Your real keys, checked ${formatMoment(onServer.checkedAt)}.`
              : 'Not your keys. Whoever starts a chat with you may reach someone else.'}
        </dd>
        <dt>Key for new chats</dt>
        <dd>
          {signedPrekeyCreatedAt === null
            ? 'From an older version. It is replaced at the next connection.'
            : `Made ${formatMoment(signedPrekeyCreatedAt)}. A new one is made every week.`}
        </dd>
        {previousPrekeys > 0 && (
          <>
            <dt>Older ones</dt>
            <dd>
              {countOf(previousPrekeys, 'key')} for messages still on their way, deleted after 30
              days
            </dd>
          </>
        )}
        <dt>One-time keys</dt>
        <dd>
          {oneTimePrekeysOnServer} on the server. Each starts one chat, and more are made when few
          are left.
        </dd>
        <dt>Sessions</dt>
        <dd>{countOf(keys.sessions, 'session')}. Each message has a key of its own.</dd>
        {keys.skippedKeys > 0 && (
          <>
            <dt>Waiting</dt>
            <dd>
              {countOf(keys.skippedKeys, 'key')} for messages that have not arrived, deleted after
              30 days
            </dd>
          </>
        )}
      </dl>
      <p className="hint">
        The server knows who is asking, so a dishonest one could still give others something else.
        Only comparing safety numbers shows that.
      </p>
    </section>
  );
}
