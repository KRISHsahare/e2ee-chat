import { useEffect, useRef, useState } from 'react';
import type { ChatClient, KeyState, VerificationState } from '../client/chat-client.ts';
import type { OwnDevices } from '../client/devices.ts';
import type { SecurityEvent } from '../client/key-store.ts';
import { Avatar } from './Avatar.tsx';
import { Backup, RecoveryFile } from './Backup.tsx';
import { Devices } from './Devices.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { Loading } from './Loading.tsx';
import { PageHeader } from './PageHeader.tsx';
import { PassphraseSettings } from './PassphraseSettings.tsx';
import { PrivacySettings } from './Preferences.tsx';
import { EventList, SEVERITIES, SecurityEvents, useFreshEvents } from './SecurityEvents.tsx';
import { SecurityReport } from './SecurityReport.tsx';
import { formatMoment, formatTime } from './format.ts';
import {
  SECURITY_EVENTS_LINK,
  SECURITY_LINK,
  SECURITY_REPORT_LINK,
  PRIVACY_LINK,
  type SecuritySection,
  type SecurityView,
  detailsLink,
  isFocusLost,
  useHasPassphrase,
  useKeyState,
  useLogins,
  useOwnDevices,
  useSecurityEvents,
  useSettings,
  useStatus,
  showSection,
  useVerificationStates,
} from './hooks.ts';
import {
  type Finding,
  type SecurityFacts,
  findingsOf,
  lastBackup,
  unknownLogins,
} from './security-report.ts';
import { countOf } from './texts.ts';

const SHOWN_EVENTS = 5;
const VIEWS = [
  ['overview', 'Overview', SECURITY_LINK],
  ['events', 'Events', SECURITY_EVENTS_LINK],
  ['report', 'Report', SECURITY_REPORT_LINK],
] as const satisfies [SecurityView, string, string][];

interface SecurityProps {
  client: ChatClient;
  view: SecurityView;
  /** The part of the overview to go to. */
  section: SecuritySection | undefined;
  onLock: () => void;
}

/** What the user can check and decide. It gives no score, because no number could be honest. */
export function Security({ client, view, section, onLock }: SecurityProps) {
  const now = useNow();
  const status = useStatus(client);
  const hasPassphrase = useHasPassphrase(client);
  const settings = useSettings(client);
  const keys = useKeyState(client);
  const contacts = useVerificationStates(client);
  const events = useSecurityEvents(client);
  const { logins, ...reading } = useLogins(client);
  const own = useOwnDevices(client);
  const devices = own?.devices.length;
  const facts: SecurityFacts | null =
    settings && keys && contacts && events
      ? { now, status, hasPassphrase, settings, keys, contacts, events, logins, devices }
      : null;
  const isLoaded = facts !== null;
  useEffect(() => {
    if (isLoaded && section) showSection(section);
  }, [isLoaded, section]);

  return (
    <main className="settings security">
      <PageHeader title="Security" views={VIEWS} view={view} />
      {!facts ? (
        <Loading label="Loading" />
      ) : view === 'report' ? (
        <SecurityReport facts={facts} />
      ) : view === 'events' ? (
        <Timeline client={client} facts={facts} />
      ) : (
        <>
          <Findings findings={findingsOf(facts)} />
          <Overview facts={facts} own={own} />
          <div className="panels">
            <div>
              <PassphraseSettings client={client} settings={facts.settings} onLock={onLock} />
              {own && (own.canManage || client.isLinked) && <Devices client={client} own={own} />}
              <Logins
                client={client}
                logins={logins}
                {...reading}
                canLink={own?.canManage === true || client.isLinked}
              />
              <Verification contacts={facts.contacts} />
            </div>
            <div>
              <Keys keys={facts.keys} />
              <Backup client={client} />
              {own?.canManage && <RecoveryFile client={client} />}
              <PrivacySettings client={client} settings={facts.settings} />
            </div>
          </div>
          {/* Last, because it grows while the page is open. Nobody should miss a button above. */}
          <LatestEvents client={client} events={facts.events} />
        </>
      )}
      <footer className="hint">
        This is an educational project and has not been audited. What the encryption cannot hide is
        listed <a href={PRIVACY_LINK}>in the settings</a>. <a href="/lab.html">The Security Lab</a>{' '}
        shows attacks on sample users. Nothing from it appears here.
      </footer>
    </main>
  );
}

/** The time, renewed every minute. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

function Timeline({ client, facts }: { client: ChatClient; facts: SecurityFacts }) {
  const fresh = useFreshEvents(client, facts.events);
  return <SecurityEvents events={facts.events} fresh={fresh} now={facts.now} />;
}

const SECTION_NAMES: Record<NonNullable<Finding['section']>, string> = {
  passphrase: 'Go to passphrase',
  verification: 'Go to contacts’ keys',
  logins: 'Go to logins',
  keys: 'Go to your keys',
  backup: 'Go to backup',
};

function Findings({ findings }: { findings: Finding[] }) {
  const warnings = findings.filter(({ severity }) => severity !== 'info');
  const advice = findings.filter(({ severity }) => severity === 'info');
  return (
    <section className="panel findings" aria-labelledby="findings-title">
      <h3 id="findings-title">
        {warnings.length === 0
          ? 'No unresolved warnings'
          : countOf(warnings.length, 'unresolved warning')}
      </h3>
      {warnings.length === 0 && (
        <p className="hint">The app found nothing wrong. It cannot notice every attack.</p>
      )}
      <FindingList findings={warnings} />
      {advice.length > 0 && <h4>What you can improve</h4>}
      <FindingList findings={advice} />
    </section>
  );
}

function FindingList({ findings }: { findings: Finding[] }) {
  if (findings.length === 0) return null;
  return (
    <ul className="finding-list">
      {findings.map(({ id, severity, title, text, user, section }) => (
        <li key={id} className={`is-${severity}`}>
          <Icon name={severity === 'info' ? 'advice' : SEVERITIES[severity].icon} />
          <div>
            <p>
              <strong>{title}</strong>
            </p>
            <p>{text}</p>
          </div>
          {user !== undefined ? (
            <a className="button is-quiet" href={detailsLink(user)}>
              Open {user}
            </a>
          ) : (
            section && (
              <button
                type="button"
                className="button is-quiet"
                onClick={() => {
                  showSection(section); // Not a link, which works only once in a row.
                }}
              >
                {SECTION_NAMES[section]}
              </button>
            )
          )}
        </li>
      ))}
    </ul>
  );
}

type Tone = 'good' | 'bad' | 'plain';

/** The state of each part, as words. Green only for what the app or the user has checked. */
function Overview({ facts, own }: { facts: SecurityFacts; own: OwnDevices | undefined }) {
  const { hasPassphrase, settings, keys, contacts, events, logins, status } = facts;
  const compared = contacts.filter(({ state }) => state === 'verified').length;
  const changed = contacts.some(({ state }) => state === 'changed');
  const others = unknownLogins(logins ?? []).length;
  const devices = own?.devices.length ?? 1;
  const backup = lastBackup(events);
  const tiles: { icon: IconName; label: string; value: string; detail: string; tone: Tone }[] = [
    {
      icon: 'lock',
      label: 'Stored data',
      value: hasPassphrase ? 'Encrypted' : 'Not encrypted',
      detail: !hasPassphrase
        ? 'No passphrase is set'
        : settings.lockAfter === 0
          ? 'Never locks by itself'
          : `Locks after ${countOf(settings.lockAfter, 'minute')}`,
      tone: hasPassphrase ? 'good' : 'plain',
    },
    {
      icon: 'key',
      label: 'Your keys on the server',
      value: keys.onServer === null ? 'Not checked' : keys.onServer.isOurs ? 'Yours' : 'Not yours',
      detail:
        keys.onServer === null
          ? 'Checked when you are online'
          : `Checked ${formatMoment(keys.onServer.checkedAt)}`,
      tone: keys.onServer === null ? 'plain' : keys.onServer.isOurs ? 'good' : 'bad',
    },
    {
      icon: 'people',
      label: 'Contacts compared',
      value: `${String(compared)} of ${String(contacts.length)}`,
      detail: changed ? 'Someone has new keys' : 'By safety number',
      tone: changed
        ? 'bad'
        : contacts.length > 0 && compared === contacts.length
          ? 'good'
          : 'plain',
    },
    {
      icon: 'login',
      label: 'Logins',
      value: logins ? String(logins.length) : 'Unknown',
      detail: !logins
        ? status === 'online'
          ? 'No answer from the server'
          : 'You are not connected'
        : others > 0
          ? `${String(others)} not from here`
          : logins.length > 1
            ? 'Only your devices, says the server'
            : 'Only this browser, says the server',
      tone: others > 0 ? 'bad' : 'plain',
    },
    {
      icon: 'device',
      label: 'Devices',
      value: devices === 1 ? '1 browser' : String(devices),
      detail: own?.devices.some(({ isCurrent, isFirst }) => isCurrent && !isFirst)
        ? 'Your first device manages them'
        : !own?.canManage
          ? 'This server allows no others'
          : devices === 1
            ? 'You can link more'
            : 'On the list signed here',
      tone: 'plain',
    },
    {
      icon: 'chat',
      label: 'Encrypted sessions',
      value: String(keys.sessions),
      detail:
        keys.skippedKeys > 0
          ? `${countOf(keys.skippedKeys, 'message')} still missing`
          : 'No gaps known',
      tone: keys.skippedKeys > 0 ? 'bad' : 'plain',
    },
    {
      icon: 'archive',
      label: 'Backup',
      value: backup === null ? 'None recorded' : 'Encrypted',
      detail:
        backup === null ? 'Chats are only here' : `${formatMoment(backup)}. Did you save the file?`,
      tone: 'plain',
    },
  ];
  return (
    <section aria-labelledby="overview-title">
      <h3 id="overview-title" className="visually-hidden">
        Overview
      </h3>
      <dl className="tiles">
        {tiles.map(({ icon, label, value, detail, tone }) => (
          <div key={label} className={`tile is-${tone}`}>
            <dt>
              <Icon name={icon} />
              {label}
            </dt>
            <dd className="tile-value">{value}</dd>
            <dd className="hint">{detail}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function LatestEvents({ client, events }: { client: ChatClient; events: SecurityEvent[] }) {
  const fresh = useFreshEvents(client, events);
  return (
    <section className="panel" aria-labelledby="events-title">
      <h3 id="events-title">What happened</h3>
      {events.length === 0 ? (
        <p>Nothing yet. Changed keys, missing messages and unknown logins are listed here.</p>
      ) : (
        <>
          <EventList events={events.slice(0, SHOWN_EVENTS)} fresh={fresh} />
          <a className="button is-quiet" href={SECURITY_EVENTS_LINK}>
            Show all {countOf(events.length, 'event')}
          </a>
        </>
      )}
    </section>
  );
}

const STATES = [
  ['changed', 'Changed. Nothing is sent until you accept them', 'changed'],
  ['not-verified', 'Not compared yet', 'not compared'],
  ['verified', 'Compared by you', 'compared'],
] as const satisfies [VerificationState['state'], string, string][];

function Verification({ contacts }: { contacts: VerificationState[] }) {
  return (
    <section className="panel" aria-labelledby="verification-title">
      <h3 id="verification-title" tabIndex={-1}>
        Your contacts’ keys
      </h3>
      <p>
        The server hands out the keys, so it could hand out false ones. Compare safety numbers to be
        sure that yours are real.
      </p>
      {contacts.length === 0 && <p className="hint">You have not exchanged messages yet.</p>}
      <VerificationBar contacts={contacts} />
      {STATES.map(([state, title]) => {
        const having = contacts.filter((contact) => contact.state === state);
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
                  {state !== 'verified' && (
                    <a className="button is-quiet" href={detailsLink(username)}>
                      {state === 'changed' ? 'Check' : 'Compare'}
                      <span className="visually-hidden"> {username}</span>
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

/** The shares of the three states. The lists below it name everyone. */
function VerificationBar({ contacts }: { contacts: VerificationState[] }) {
  if (contacts.length === 0) return null;
  const parts = STATES.map(([state, , label]) => ({
    state,
    label,
    count: contacts.filter((contact) => contact.state === state).length,
  })).filter(({ count }) => count > 0);
  return (
    <div className="shares">
      <div className="shares-bar" aria-hidden>
        {parts.map(({ state, count }) => (
          <span key={state} className={`is-${state}`} style={{ flexGrow: count }} />
        ))}
      </div>
      <ul className="legend">
        {parts.map(({ state, label, count }) => (
          <li key={state} className={`is-${state}`}>
            {count} {label}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Logins({
  client,
  logins,
  reload,
  readAt,
  isReading,
  canLink,
}: { client: ChatClient; canLink: boolean } & ReturnType<typeof useLogins>) {
  const status = useStatus(client);
  const title = useRef<HTMLHeadingElement>(null);
  const others = logins?.filter(({ isCurrent }) => !isCurrent) ?? [];
  /** The logins that the user ends, and how far that is. */
  const [ending, setEnding] = useState<{ ids: string[]; state: 'busy' | 'done' | 'failed' }>();
  const isBusy = (id: string) => ending?.state === 'busy' && ending.ids.includes(id);
  const end = async (id?: string) => {
    if (ending?.state === 'busy') return;
    const ids = id === undefined ? others.map((login) => login.id) : [id];
    setEnding({ ids, state: 'busy' });
    try {
      await client.endLogin(id);
      setEnding({ ids, state: 'done' });
    } catch (error) {
      console.error(error);
      setEnding({ ids, state: 'failed' });
    }
    reload();
  };
  // Only the new list from the server says that it is true.
  const isEnded = ending?.state === 'done' && logins?.every(({ id }) => !ending.ids.includes(id));
  useEffect(() => {
    if (isEnded && isFocusLost()) title.current?.focus({ preventScroll: true });
  }, [isEnded]);

  return (
    <section className="panel" aria-labelledby="logins-title">
      <h3 ref={title} id="logins-title" tabIndex={-1}>
        Logins
      </h3>
      <p>
        {canLink
          ? 'Each of your devices should have one login.'
          : 'Your account lives only in this browser, so there should be one login.'}{' '}
        Another one can be yours from before a crash. If it is connected now, someone may have
        copied your keys: then end it, delete this account and create a new one.
      </p>
      {!canLink && (
        <p className="hint">
          Linking a second device is switched off on this server, so there are none to show or
          remove.
        </p>
      )}
      {status !== 'online' && !logins && <p className="hint">You see them when you are online.</p>}
      {logins === null && <p className="error">The server did not answer.</p>}
      {logins && (
        <ul className="logins">
          {logins.map(({ id, isCurrent, isLinkedDevice, isConnected, createdAt, lastUsedAt }) => (
            <li key={id}>
              <Icon name={isCurrent || isLinkedDevice ? 'device' : 'login'} />
              <p>
                <strong>
                  {isCurrent ? 'This browser' : isLinkedDevice ? 'Linked device' : 'Another login'}
                </strong>
                <span className="hint">
                  Since {formatMoment(createdAt)}.{' '}
                  {isConnected ? 'Connected now' : `Last used ${formatMoment(lastUsedAt)}`}
                </span>
              </p>
              {!isCurrent && (
                <button
                  type="button"
                  className="button is-quiet"
                  aria-disabled={isBusy(id)}
                  onClick={() => void end(id)}
                >
                  {isBusy(id) ? 'Ending' : 'End'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {isEnded && (
        <p className="confirmation" role="status">
          The server says that {ending.ids.length === 1 ? 'this login has' : 'these logins have'}{' '}
          ended.
        </p>
      )}
      {ending?.state === 'failed' && (
        <p className="error" role="alert">
          The server did not confirm this. The login may still be active, so try again.
        </p>
      )}
      <div className="button-row">
        {others.length > 1 && (
          <button
            type="button"
            className="button is-quiet"
            aria-disabled={ending?.state === 'busy'}
            onClick={() => void end()}
          >
            End all others
          </button>
        )}
        <button
          type="button"
          className="button is-quiet"
          disabled={status !== 'online'}
          aria-disabled={isReading}
          onClick={() => {
            if (!isReading) reload();
          }}
        >
          {isReading ? 'Checking' : 'Check again'}
        </button>
        {readAt !== undefined && <span className="hint">Read at {formatTime(readAt)}</span>}
      </div>
      <p className="hint">The server makes this list. A dishonest one could leave something out.</p>
    </section>
  );
}

function Keys({ keys }: { keys: KeyState }) {
  const { signedPrekeyCreatedAt, previousPrekeys, oneTimePrekeysOnServer, onServer } = keys;
  return (
    <section className="panel" aria-labelledby="keys-title">
      <h3 id="keys-title" tabIndex={-1}>
        Your keys
      </h3>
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
