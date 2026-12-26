import { expect, it } from 'vitest';
import type { ChatMessage } from '../src/client/key-store.ts';
import { fits, readRules } from '../src/client/search.ts';
import { befriend, messageWith, online, startNetwork } from './network.ts';

// A Wednesday, in the time zone of this computer.
const NOW = new Date(2026, 6, 15, 12);
const PEOPLE = [
  { username: 'anna', name: 'Anna Smith' },
  { username: 'anna_2', name: 'Anna' },
  { username: 'tom', name: '' },
];
const read = (query: string) => readRules(query, PEOPLE, 'me_myself', NOW);
const day = (year: number, month: number, date: number) =>
  new Date(year, month - 1, date).getTime();

startNetwork();

it('reads a person, a kind and a time', () => {
  expect(read('Photos from Anna last week')).toEqual({
    from: ['anna', 'anna_2'],
    kinds: ['image'],
    since: day(2026, 7, 6),
    until: day(2026, 7, 13),
    words: [],
  });
  expect(read('from tom, voice messages, yesterday')).toEqual({
    from: ['tom'],
    kinds: ['voice'],
    since: day(2026, 7, 14),
    until: day(2026, 7, 15),
    words: [],
  });
});

it('keeps the other words', () => {
  expect(read('invoice from tom today')).toMatchObject({ from: ['tom'], words: ['invoice'] });
});

it('knows people by username, whole name or one word of it', () => {
  expect(read('from anna_2')?.from).toEqual(['anna_2']);
  expect(read('from smith')?.from).toEqual(['anna']);
  expect(read('from Anna Smith')?.from).toEqual(['anna']);
  expect(read('from me')?.from).toEqual(['me_myself']);
  expect(read('from anna from tom')?.from).toEqual(['anna', 'anna_2', 'tom']);
});

it('takes the start of a name only while it is being written', () => {
  expect(read('from to')?.from).toEqual(['tom']);
  expect(read('from to photos')?.from).toBeUndefined();
});

it('leaves ordinary sentences alone', () => {
  for (const query of [
    '',
    'from scratch',
    'we may go',
    'march on',
    'the last one',
    'constructor',
  ]) {
    expect(read(query), query).toBeUndefined();
  }
});

it.each([
  ['today', day(2026, 7, 15), day(2026, 7, 16)],
  ['this week', day(2026, 7, 13), day(2026, 7, 20)],
  ['this month', day(2026, 7, 1), day(2026, 8, 1)],
  ['last month', day(2026, 6, 1), day(2026, 7, 1)],
  ['this year', day(2026, 1, 1), day(2027, 1, 1)],
  ['last year', day(2025, 1, 1), day(2026, 1, 1)],
  // The newest one that has begun.
  ['wednesday', day(2026, 7, 15), day(2026, 7, 16)],
  ['on Thursday', day(2026, 7, 9), day(2026, 7, 10)],
  ['december', day(2025, 12, 1), day(2026, 1, 1)],
  ['in may', day(2026, 5, 1), day(2026, 6, 1)],
  ['march 2024', day(2024, 3, 1), day(2024, 4, 1)],
  ['in 2024', day(2024, 1, 1), day(2025, 1, 1)],
  ['from last week', day(2026, 7, 6), day(2026, 7, 13)],
])('understands %s', (query, since, until) => {
  expect(read(query)).toEqual({ since, until, words: [] });
});

it('starts a week on Monday, also on a Sunday', () => {
  const sunday = new Date(2026, 6, 19, 23, 59);
  expect(readRules('this week', [], 'me_myself', sunday)?.since).toBe(day(2026, 7, 13));
});

const message = (more: Partial<ChatMessage>): ChatMessage => ({
  seq: 1,
  peer: 'anna',
  id: '00',
  status: 'received',
  text: '',
  sentAt: day(2026, 7, 8),
  problem: null,
  ...more,
});
const photo = { kind: 'image', name: 'Beach.jpg' } as NonNullable<ChatMessage['file']>;
const matches = (query: string, more: Partial<ChatMessage>) => {
  const rules = read(query);
  return rules !== undefined && fits(message(more), rules, 'me_myself');
};

it('compares every rule with the message', () => {
  expect(matches('photos from anna last week', { file: photo })).toBe(true);
  expect(matches('photos from anna last week', {})).toBe(false);
  expect(matches('photos from tom last week', { file: photo })).toBe(false);
  expect(matches('photos last week', { file: photo, sentAt: day(2026, 7, 13) })).toBe(false);
  expect(matches('photos last week', { file: photo, sentAt: day(2026, 7, 6) })).toBe(true);
  expect(matches('beach photos', { file: photo })).toBe(true);
  expect(matches('beach party photos', { file: photo, text: 'The PARTY' })).toBe(true);
  expect(matches('beach party photos', { file: photo })).toBe(false);
});

it('knows who wrote a message', () => {
  expect(matches('from me', { status: 'read' })).toBe(true);
  expect(matches('from anna', { status: 'read' })).toBe(false);
  expect(matches('from tom', { peer: 'group:1', from: 'tom' })).toBe(true);
});

it('never finds what is not a readable message', () => {
  for (const status of ['event', 'unreadable', 'unsupported'] as const) {
    expect(matches('last week', { status }), status).toBe(false);
  }
  expect(matches('last week', { isDeleted: true })).toBe(false);
});

it('finds by rules, still finds the plain text, and sends nothing', async () => {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await befriend(alice, bob);
  await alice.client.send('bob', 'The keys are here');
  await messageWith(bob, 'alice', 'The keys are here');
  await bob.client.send('alice', 'A letter from alice');
  await messageWith(alice, 'bob', 'A letter from alice');
  bob.sent.length = 0;
  const search = async (query: string) => {
    const rules = readRules(query, [{ username: 'alice', name: '' }], 'bob', new Date());
    return (await bob.client.search(query, rules)).map(({ text }) => text);
  };
  expect(await search('from alice')).toEqual(['A letter from alice', 'The keys are here']);
  expect(await search('keys from alice today')).toEqual(['The keys are here']);
  expect(await search('from me')).toEqual(['A letter from alice']);
  expect(bob.sent).toEqual([]);
});

it('does not lose old text behind many messages that fit a rule', async () => {
  const [alice, bob] = [await online('alice'), await online('bob')];
  await befriend(alice, bob);
  await alice.client.send('bob', 'Is it today?');
  for (let n = 0; n < 55; n++) await alice.client.send('bob', `Hay ${String(n)}`);
  const rules = readRules('today', [], 'alice', new Date());
  const found = await alice.client.search('today', rules);
  expect(found.at(-1)?.text).toBe('Is it today?');
  expect(found).toHaveLength(51);
});
