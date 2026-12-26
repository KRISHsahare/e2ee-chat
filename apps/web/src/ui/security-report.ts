/**
 * What the app knows about its own security, and what follows from it. Pure, so that it can be
 * tested. It only ever gets names, numbers and dates, never a message or a key.
 */
import type {
  ConnectionStatus,
  KeyState,
  OwnLogin,
  VerificationState,
} from '../client/chat-client.ts';
import {
  EVENT_FACTS,
  type SecurityEvent,
  type Settings,
  type Severity,
  isImportant,
} from '../client/key-store.ts';
import { formatMoment } from './format.ts';
import { countOf, describeSecurityEvent } from './texts.ts';

const DAY_MS = 24 * 60 * 60_000;
const OLD_BACKUP_MS = 30 * DAY_MS;
export const REPORT_DAYS = 30;
const MAX_LISTED_EVENTS = 20;

export interface SecurityFacts {
  now: number;
  status: ConnectionStatus;
  hasPassphrase: boolean;
  settings: Settings;
  keys: KeyState;
  contacts: VerificationState[];
  /** Newest first. */
  events: SecurityEvent[];
  /** Undefined before the server answered, null if it did not. */
  logins: OwnLogin[] | null | undefined;
  /** How many devices the account has. Undefined if the server did not say. */
  devices?: number | undefined;
}

/** Logins that are neither from here nor from a device that was linked. */
export const unknownLogins = (logins: OwnLogin[]): OwnLogin[] =>
  logins.filter(({ isCurrent, isLinkedDevice }) => !isCurrent && !isLinkedDevice);

/** Something that is not right now, or could be better. "info" is a recommendation. */
export interface Finding {
  id: string;
  severity: Severity;
  title: string;
  text: string;
  /** Where to deal with it: a contact, or a part of the security page. */
  user?: string;
  section?: 'passphrase' | 'verification' | 'logins' | 'keys' | 'backup';
}

/**
 * Follows from the state now, not from events, so a finding disappears once it was dealt with. The
 * most serious come first.
 */
export function findingsOf(facts: SecurityFacts): Finding[] {
  const { now, status, hasPassphrase, settings, keys, contacts, events, logins } = facts;
  const found: Finding[] = [];

  if (keys.onServer && !keys.onServer.isOurs) {
    found.push({
      id: 'own-keys',
      severity: 'alert',
      title: 'The server gives others keys that are not yours',
      text: 'Warn your contacts outside this app, and do not use this account for anything private.',
      section: 'keys',
    });
  }
  for (const { username, state } of contacts) {
    if (state === 'changed') {
      found.push({
        id: `changed:${username}`,
        severity: 'alert',
        title: `The keys for ${username} changed`,
        text: 'Nothing is sent to them. Compare the new safety number, then accept the new keys.',
        user: username,
      });
    } else if (state === 'not-verified' && lastComparison(events, username) === 'different') {
      found.push({
        id: `different:${username}`,
        severity: 'alert',
        title: `The safety number of ${username} did not match`,
        text: 'Someone may be reading your messages. Compare again, in person or on a call.',
        user: username,
      });
    }
  }
  const others = unknownLogins(logins ?? []);
  if (others.length > 0) {
    found.push({
      id: 'logins',
      severity: 'alert',
      title: `There ${others.length === 1 ? 'is 1 other login' : `are ${String(others.length)} other logins`}`,
      text: 'If it is not yours from before a crash, someone has your keys. End it, and move to a new account.',
      section: 'logins',
    });
  }
  if (status === 'refused') {
    found.push({
      id: 'refused',
      severity: 'warning',
      title: 'The server does not accept this account',
      text: 'You can read what is stored here, but nothing is sent or received.',
      section: 'keys',
    });
  }
  for (const { username, missingMessages } of contacts) {
    if (missingMessages === 0) continue;
    found.push({
      id: `missing:${username}`,
      severity: 'warning',
      title: `${countOf(missingMessages, 'message')} from ${username} did not arrive`,
      text: 'The server may hold them back, or they waited too long. Ask what you missed.',
      user: username,
    });
  }

  if (!hasPassphrase) {
    found.push({
      id: 'passphrase',
      severity: 'info',
      title: 'Set a passphrase',
      text: 'Without one, anybody who can use this browser, or copy its files, can read your messages.',
      section: 'passphrase',
    });
  } else if (settings.lockAfter === 0) {
    found.push({
      id: 'lock',
      severity: 'info',
      title: 'Let the app lock itself',
      text: 'It never locks by itself now, and the passphrase protects nothing while it is open.',
      section: 'passphrase',
    });
  }
  const unchecked = contacts.filter(({ state }) => state === 'not-verified').length;
  if (unchecked > 0) {
    found.push({
      id: 'verification',
      severity: 'info',
      title: `Compare safety numbers with ${countOf(unchecked, 'contact')}`,
      text: 'Only that shows whether the server gave you their real keys.',
      section: 'verification',
    });
  }
  const backup = lastBackup(events);
  if (backup === null || now - backup > OLD_BACKUP_MS) {
    found.push({
      id: 'backup',
      severity: 'info',
      title: backup === null ? 'Make a backup' : 'Make a new backup',
      text:
        backup === null
          ? (facts.devices ?? 1) > 1
            ? 'Your other devices may have only a part of your chats, and no earlier files.'
            : 'Your chats are only in this browser. If its data is deleted, they are gone.'
          : `The last one is from ${formatMoment(backup)}. Newer messages are not in it.`,
      section: 'backup',
    });
  }
  const order: Severity[] = ['alert', 'warning', 'info'];
  return found.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
}

/** How the last comparison with a contact ended, if new keys have not been accepted since. */
function lastComparison(events: SecurityEvent[], username: string) {
  const last = events.find(
    ({ kind, user }) =>
      user === username &&
      ['verification-failed', 'verified', 'unverified', 'keys-accepted'].includes(kind),
  );
  return last?.kind === 'verification-failed' ? 'different' : 'other';
}

/** When the last backup was made here. Whether the file still exists, nobody can tell. */
export const lastEvent = (events: SecurityEvent[], wanted: SecurityEvent['kind']): number | null =>
  events.find(({ kind }) => kind === wanted)?.at ?? null;

export const lastBackup = (events: SecurityEvent[]): number | null =>
  lastEvent(events, 'backup-made');

export interface Report {
  createdAt: number;
  sections: { title: string; lines: string[] }[];
}

/** Everything as text. Without names, contacts are numbered, so that a report can be shown around. */
export function makeReport(facts: SecurityFacts, options: { hasNames: boolean }): Report {
  const { now, status, hasPassphrase, settings, keys, contacts, logins } = facts;
  const names = new Map(
    [
      ...new Set([
        ...contacts.map(({ username }) => username),
        ...facts.events.map(({ user }) => user),
      ]),
    ]
      .filter((name) => name !== undefined)
      .map((name, index) => [name, options.hasNames ? name : `contact ${String(index + 1)}`]),
  );
  const shown = (name: string) => names.get(name) ?? name;
  const named: SecurityFacts = {
    ...facts,
    contacts: contacts.map((one) => ({ ...one, username: shown(one.username) })),
    events: facts.events.map(({ user, ...event }) =>
      user === undefined ? event : { ...event, user: shown(user) },
    ),
  };
  const findings = findingsOf(named);
  const describe = ({ title, text }: Finding) => `${title}. ${text}`;
  const having = (state: VerificationState['state']) =>
    named.contacts.filter((contact) => contact.state === state).map(({ username }) => username);
  const list = (all: string[]) => (all.length === 0 ? 'none' : all.join(', '));
  const recent = named.events.filter(({ at }) => at > now - REPORT_DAYS * DAY_MS);
  const important = recent.filter(isImportant);
  const backup = lastBackup(named.events);
  const others = unknownLogins(logins ?? []).length;
  const missing = contacts.reduce((total, contact) => total + contact.missingMessages, 0);

  return {
    createdAt: now,
    sections: [
      {
        title: 'Unresolved warnings',
        lines: orNone(
          findings.filter(({ severity }) => severity !== 'info').map(describe),
          'The app found none. It cannot notice every attack.',
        ),
      },
      {
        title: 'Recommendations',
        lines: orNone(
          findings.filter(({ severity }) => severity === 'info').map(describe),
          'None from what the app can check.',
        ),
      },
      {
        title: 'This device',
        lines: [
          (facts.devices ?? 1) > 1
            ? `The account has ${countOf(facts.devices ?? 1, 'device')}. The first one added the others.`
            : 'The account works in this browser only.',
          hasPassphrase
            ? 'Messages, contacts and settings are encrypted with a passphrase. Usernames, times and private keys are not covered.'
            : 'Messages are stored without a passphrase.',
          ...(hasPassphrase
            ? [
                settings.lockAfter === 0
                  ? 'The app does not lock itself.'
                  : `The app locks itself after ${countOf(settings.lockAfter, 'minute')} without use.`,
              ]
            : []),
          backup === null
            ? 'No backup is recorded.'
            : `The last backup was made on ${formatMoment(backup)}. The app cannot tell whether the file still exists.`,
        ],
      },
      {
        title: 'Logins and sessions',
        lines: [
          logins
            ? `The server lists ${countOf(logins.length, 'login')}. ${others === 0 ? 'None is from elsewhere.' : `${String(others)} not from your devices.`} It could leave some out.`
            : 'The server’s list of logins is not available now.',
          status === 'online' ? 'The app is connected.' : 'The app is not connected.',
          `${countOf(keys.sessions, 'encrypted session')} with ${countOf(contacts.length, 'contact')}.`,
          missing === 0
            ? 'No gap in the messages received. The newest ones cannot be checked.'
            : `${countOf(missing, 'message')} never arrived, although later ones did.`,
        ],
      },
      {
        title: 'Your keys',
        lines: [
          keys.onServer === null
            ? 'What the server gives others was not checked since the app was opened.'
            : `The server ${keys.onServer.isOurs ? 'gave us your real keys' : 'gave us keys that are not yours'} on ${formatMoment(keys.onServer.checkedAt)}. It could still give others something else.`,
          keys.signedPrekeyCreatedAt === null
            ? 'The key for new chats is from an older version.'
            : `The key for new chats is from ${formatMoment(keys.signedPrekeyCreatedAt)}.`,
          `${countOf(keys.oneTimePrekeysOnServer, 'one-time key')} on the server.`,
        ],
      },
      {
        title: 'Verification',
        lines: [
          `Compared by you: ${list(having('verified'))}.`,
          `Not compared: ${list(having('not-verified'))}.`,
          `Changed and not accepted: ${list(having('changed'))}.`,
        ],
      },
      {
        title: `Security events of the last ${String(REPORT_DAYS)} days`,
        lines: [
          `${countOf(recent.length, 'event')}, of which ${String(countWith(recent, 'alert'))} serious and ${String(countWith(recent, 'warning'))} to look at.`,
          ...important
            .slice(0, MAX_LISTED_EVENTS)
            .map((event) => `${formatMoment(event.at)}: ${describeSecurityEvent(event).title}.`),
          ...(important.length > MAX_LISTED_EVENTS
            ? [`${String(important.length - MAX_LISTED_EVENTS)} more are in the list of events.`]
            : []),
        ],
      },
      {
        title: 'What this report cannot say',
        lines: [
          'It contains what this browser recorded or checked, and what the server claimed. There is no score, because no number could be honest.',
          'Someone who can use the unlocked browser could have changed the records.',
          'This is an educational project and has not been audited.',
        ],
      },
    ],
  };
}

export const countWith = (events: SecurityEvent[], severity: Severity) =>
  events.filter(({ kind }) => EVENT_FACTS[kind].severity === severity).length;

const orNone = (lines: string[], none: string) => (lines.length === 0 ? [none] : lines);

export function reportAsText({ createdAt, sections }: Report): string {
  return [
    `AEGIS security report, ${formatMoment(createdAt)}`,
    ...sections.map(({ title, lines }) => [title, ...lines.map((line) => `- ${line}`)].join('\n')),
    '',
  ].join('\n\n');
}
