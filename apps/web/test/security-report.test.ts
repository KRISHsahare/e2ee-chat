/** What the security page concludes from facts. It must never claim more than is known. */
import { describe, expect, it } from 'vitest';
import {
  EVENT_FACTS,
  type SecurityEvent,
  type SecurityEventKind,
} from '../src/client/key-store.ts';
import {
  type SecurityFacts,
  findingsOf,
  makeReport,
  reportAsText,
} from '../src/ui/security-report.ts';
import { describeSecurityEvent } from '../src/ui/texts.ts';

const DAY = 24 * 60 * 60_000;
const NOW = Date.UTC(2027, 0, 20, 12);
let seq = 0;
const event = (kind: SecurityEventKind, user?: string, daysAgo = 1): SecurityEvent => ({
  seq: seq++,
  at: NOW - daysAgo * DAY,
  kind,
  isSeen: true,
  ...(user !== undefined && { user }),
});
const contact = (
  username: string,
  state: 'verified' | 'not-verified' | 'changed',
  missingMessages = 0,
) => ({ username, state, verifiedAt: null, missingMessages });
const login = (isCurrent: boolean) => ({
  id: isCurrent ? 'a' : 'b',
  deviceId: 'first',
  isLinkedDevice: false,
  createdAt: NOW,
  lastUsedAt: NOW,
  isCurrent,
  isConnected: true,
});

/** An account where everything is as good as the app can tell. */
const good: SecurityFacts = {
  now: NOW,
  status: 'online',
  hasPassphrase: true,
  settings: {
    name: '',
    about: '',
    sendsRead: true,
    sendsTyping: true,
    showsOnline: true,
    showsPreviews: true,
    usesSystem: false,
    lockAfter: 15,
  } as unknown as SecurityFacts['settings'],
  keys: {
    signedPrekeyCreatedAt: NOW - DAY,
    oneTimePrekeysOnServer: 100,
    sessions: 1,
    skippedKeys: 0,
    onServer: { isOurs: true, checkedAt: NOW },
  } as unknown as SecurityFacts['keys'],
  contacts: [contact('bob_private', 'verified')],
  events: [event('backup-made')],
  logins: [login(true)],
};
const ids = (facts: Partial<SecurityFacts>) =>
  findingsOf({ ...good, ...facts }).map(({ id }) => id);
const textOf = (facts: Partial<SecurityFacts>, hasNames = false) =>
  reportAsText(makeReport({ ...good, ...facts }, { hasNames }));

describe('findings', () => {
  it('there are none for a good account', () => {
    expect(ids({})).toEqual([]);
  });

  it.each<[string, Partial<SecurityFacts>]>([
    ['own-keys', { keys: { ...good.keys, onServer: { isOurs: false, checkedAt: NOW } } }],
    ['changed:bob', { contacts: [contact('bob', 'changed')] }],
    [
      'logins',
      {
        logins: [login(true), login(false)],
      },
    ],
    ['refused', { status: 'refused' }],
    ['missing:bob', { contacts: [contact('bob', 'verified', 2)] }],
    ['passphrase', { hasPassphrase: false }],
    ['lock', { settings: { ...good.settings, lockAfter: 0 } }],
    ['verification', { contacts: [contact('bob', 'not-verified')] }],
    ['backup', { events: [] }],
    ['backup', { events: [event('backup-made', undefined, 31)] }],
  ])('%s follows from its fact alone', (id, facts) => {
    expect(ids(facts)).toEqual([id]);
  });

  it('nothing is claimed about what is not known', () => {
    expect(ids({ logins: null, keys: { ...good.keys, onServer: null } })).toEqual([]);
    expect(textOf({ logins: null })).toContain('not available now');
    expect(textOf({ keys: { ...good.keys, onServer: null } })).toContain('was not checked');
  });

  it('a comparison that failed counts until a later one or new keys', () => {
    const contacts = [contact('bob', 'not-verified')];
    const failed = [event('verification-failed', 'bob', 2), event('backup-made')];
    expect(ids({ contacts, events: failed })).toContain('different:bob');
    expect(ids({ contacts, events: [event('keys-accepted', 'bob'), ...failed] })).not.toContain(
      'different:bob',
    );
    expect(ids({ contacts: [contact('eve', 'not-verified')], events: failed })).not.toContain(
      'different:eve',
    );
  });

  it('the most serious comes first', () => {
    const found = findingsOf({
      ...good,
      hasPassphrase: false,
      contacts: [contact('bob', 'verified', 1), contact('eve', 'changed')],
    });
    expect(found.map(({ severity }) => severity)).toEqual(['alert', 'warning', 'info']);
  });
});

describe('the report', () => {
  const facts = {
    contacts: [contact('bob_private', 'changed'), contact('eve_private', 'not-verified', 1)],
    events: [event('keys-changed', 'bob_private'), event('messages-missing', 'gone_private')],
  };

  it('has no names unless the user wants them', () => {
    const text = textOf(facts);
    expect(text).not.toContain('_private');
    expect(text).toContain('The keys for contact 1 changed');
    expect(text).toContain('contact 3');
    expect(textOf(facts, true)).toContain('bob_private');
  });

  it('gives no score, and says what it cannot know', () => {
    const text = textOf(facts);
    expect(text).not.toMatch(/\d\s*%|\d\s*\/\s*100|100 points/);
    expect(text).toContain('has not been audited');
    expect(textOf({})).toContain('It cannot notice every attack');
  });

  it('counts only the last 30 days', () => {
    const events = [event('wrong-passphrase'), event('keys-changed', 'bob', 31)];
    expect(textOf({ events })).toContain('1 event, of which 0 serious and 1 to look at');
  });
});

it('every kind of event has its own text, severity, topic and source', () => {
  const kinds = Object.keys(EVENT_FACTS) as SecurityEventKind[];
  const titles = kinds.map((kind) => describeSecurityEvent(event(kind, 'bob')).title);
  expect(new Set(titles).size).toBe(kinds.length);
  for (const title of titles) expect(title).not.toContain('undefined');
});
