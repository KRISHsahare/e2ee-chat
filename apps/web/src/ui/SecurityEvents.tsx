import { useEffect, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import {
  EVENT_FACTS,
  type EventSource,
  type EventTopic,
  type SecurityEvent,
  type Severity,
} from '../client/key-store.ts';
import { useAttempt } from './attempt.ts';
import { formatDay, formatMoment, isSameDay } from './format.ts';
import { detailsLink } from './hooks.ts';
import { Icon, type IconName } from './Icon.tsx';
import { countWith } from './security-report.ts';
import { countOf, describeSecurityEvent } from './texts.ts';

const DAYS = 14;
const PAGE = 50;

export const SEVERITIES = {
  alert: { label: 'Serious', icon: 'shieldAlert' },
  warning: { label: 'Worth a look', icon: 'alert' },
  info: { label: 'Normal', icon: 'shield' },
} as const satisfies Record<Severity, { label: string; icon: IconName }>;
const TOPICS: Record<EventTopic, string> = {
  keys: 'Keys and contacts',
  messages: 'Messages',
  logins: 'Logins',
  browser: 'This browser',
};
/** The server can be wrong or lie, so the user should know what comes from it. */
const SOURCES: Record<EventSource, string> = {
  user: 'You did this here',
  checked: 'Noticed by this browser',
  server: 'Reported by the server',
};
const ORDER: Severity[] = ['alert', 'warning', 'info'];

/** Marks events as seen while they are on the screen. Gives those that were new. */
export function useFreshEvents(client: ChatClient, events: SecurityEvent[]): ReadonlySet<number> {
  const attempt = useAttempt();
  /** Seen now, but still marked as new until the user leaves. */
  const [fresh, setFresh] = useState<ReadonlySet<number>>(new Set());
  const unseen = events.filter(({ seq, isSeen }) => !isSeen && !fresh.has(seq));
  if (unseen.length > 0) setFresh(new Set([...fresh, ...unseen.map(({ seq }) => seq)]));

  useEffect(() => {
    const markSeen = () => {
      if (document.visibilityState !== 'visible') return;
      if (events.some(({ isSeen }) => !isSeen)) attempt(client.markEventsSeen());
    };
    markSeen();
    document.addEventListener('visibilitychange', markSeen);
    return () => {
      document.removeEventListener('visibilitychange', markSeen);
    };
  }, [attempt, client, events]);
  return fresh;
}

/** Everything recorded, with filters. A day in the chart is a filter too. */
export function SecurityEvents({
  events,
  fresh,
  now,
}: {
  events: SecurityEvent[];
  fresh: ReadonlySet<number>;
  now: number;
}) {
  const [severity, setSeverity] = useState<Severity | 'all'>('all');
  const [topic, setTopic] = useState<EventTopic | 'all'>('all');
  const [user, setUser] = useState('');
  const [day, setDay] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const users = [...new Set(events.flatMap((event) => event.user ?? []))].sort();

  const matching = events.filter((event) => {
    const facts = EVENT_FACTS[event.kind];
    return (
      (severity === 'all' || facts.severity === severity) &&
      (topic === 'all' || facts.topic === topic) &&
      (user === '' || event.user === user)
    );
  });
  const chosen = day === null ? matching : matching.filter(({ at }) => isSameDay(at, day));
  const isFiltered = severity !== 'all' || topic !== 'all' || user !== '' || day !== null;
  const shown = chosen.slice(0, limit);
  const days = Map.groupBy(shown, ({ at }) => new Date(at).toDateString());

  return (
    <section className="panel" aria-labelledby="timeline-title">
      <h3 id="timeline-title">Security events</h3>
      <p className="hint">
        Real events of this account, with the time of this device. The newest 500 are kept, only in
        this browser. Someone who can use it unlocked could change them.
      </p>
      <div className="filters">
        <div>
          <label htmlFor="filter-severity">Severity</label>
          <select
            id="filter-severity"
            value={severity}
            onChange={({ target }) => {
              setSeverity(target.value as Severity | 'all');
            }}
          >
            <option value="all">All</option>
            {ORDER.map((one) => (
              <option key={one} value={one}>
                {SEVERITIES[one].label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="filter-topic">About</label>
          <select
            id="filter-topic"
            value={topic}
            onChange={({ target }) => {
              setTopic(target.value as EventTopic | 'all');
            }}
          >
            <option value="all">Everything</option>
            {Object.entries(TOPICS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {users.length > 0 && (
          <div>
            <label htmlFor="filter-contact">Contact</label>
            <select
              id="filter-contact"
              value={user}
              onChange={({ target }) => {
                setUser(target.value);
              }}
            >
              <option value="">Everyone</option>
              {users.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </div>
        )}
      </div>
      <EventChart events={matching} now={now} day={day} onPick={setDay} />
      <div className="found">
        <p role="status">
          {events.length === 0
            ? 'Nothing yet. Changed keys, missing messages and unknown logins are listed here.'
            : countOf(chosen.length, 'event')}
          {day !== null && ` on ${formatDay(day)}`}
        </p>
        {isFiltered && (
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setSeverity('all');
              setTopic('all');
              setUser('');
              setDay(null);
            }}
          >
            Show all events
          </button>
        )}
      </div>
      {[...days.values()].map((group) => (
        <div key={group[0]?.seq} className="timeline-day">
          <h4>{formatDay(group[0]?.at ?? now)}</h4>
          <EventList events={group} fresh={fresh} />
        </div>
      ))}
      {chosen.length > limit && (
        <button
          type="button"
          className="button is-quiet"
          onClick={() => {
            setLimit(limit + PAGE);
          }}
        >
          Show older events
        </button>
      )}
    </section>
  );
}

export function EventList({
  events,
  fresh,
}: {
  events: SecurityEvent[];
  fresh: ReadonlySet<number>;
}) {
  return (
    <ul className="security-events">
      {events.map((event) => {
        const { title, text } = describeSecurityEvent(event);
        const { severity, source } = EVENT_FACTS[event.kind];
        return (
          <li key={event.seq} className={`is-${severity}`}>
            <Icon name={SEVERITIES[severity].icon} />
            <div>
              <p>
                <strong>{title}</strong>
                {fresh.has(event.seq) && <span className="new-mark">New</span>}
              </p>
              <p>{text}</p>
              <p className="hint">
                {SEVERITIES[severity].label}.{' '}
                <time dateTime={new Date(event.at).toISOString()}>{formatMoment(event.at)}</time>.{' '}
                {SOURCES[source]}.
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
      })}
    </ul>
  );
}

/** Events for each of the last days. The list below it has the same content as text. */
function EventChart({
  events,
  now,
  day,
  onPick,
}: {
  events: SecurityEvent[];
  now: number;
  day: number | null;
  onPick: (day: number | null) => void;
}) {
  const days = Array.from({ length: DAYS }, (_, index) => {
    const date = new Date(now);
    date.setDate(date.getDate() - (DAYS - 1 - index));
    const at = date.getTime();
    return { at, events: events.filter((event) => isSameDay(event.at, at)) };
  });
  const most = Math.max(1, ...days.map((one) => one.events.length));

  return (
    <div
      className="event-chart"
      role="group"
      aria-label={`Events of the last ${String(DAYS)} days`}
    >
      <ul className="legend">
        {ORDER.map((severity) => (
          <li key={severity} className={`is-${severity}`}>
            {SEVERITIES[severity].label}
          </li>
        ))}
      </ul>
      <div className="bars">
        {days.map(({ at, events: own }) => {
          const parts = ORDER.map((severity) => ({ severity, count: countWith(own, severity) }));
          const details = parts
            .filter(({ count }) => count > 0)
            .map(
              ({ severity, count }) =>
                `${String(count)} ${SEVERITIES[severity].label.toLowerCase()}`,
            )
            .join(', ');
          const isPicked = day !== null && isSameDay(day, at);
          return (
            <button
              key={at}
              type="button"
              aria-pressed={isPicked}
              onClick={() => {
                onPick(isPicked ? null : at);
              }}
            >
              <span className="bar">
                {parts.map(
                  ({ severity, count }) =>
                    count > 0 && (
                      <span
                        key={severity}
                        className={`is-${severity}`}
                        style={{ blockSize: `${String((count / most) * 100)}%` }}
                      />
                    ),
                )}
              </span>
              <span className="bar-day" aria-hidden>
                {new Date(at).getDate()}
              </span>
              <span className="visually-hidden">
                {formatDay(at)}: {countOf(own.length, 'event')}
              </span>
              <span className="tip" aria-hidden>
                <strong>{countOf(own.length, 'event')}</strong>
                {details && <span>{details}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
