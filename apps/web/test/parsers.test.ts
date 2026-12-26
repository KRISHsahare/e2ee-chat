/** The code that reads data from the server and from other users. */
import { expect, it } from 'vitest';
import { seededRandom } from '../../../packages/crypto/src/test-helpers.ts';
import { parseServerMessage } from '../src/client/connection.ts';
import { type Content, decodeContent, encodeContent } from '../src/client/content.ts';
import { openChanges } from '../src/client/groups.ts';

it('server messages are accepted only in the documented form', () => {
  const parse = (value: unknown) => parseServerMessage(JSON.stringify(value));
  const message = { type: 'message', id: 'a', from: 'bob', payload: 'AA==' };
  expect(parse({ ...message, queuedAt: 1 })).toEqual(message);
  expect(parse({ type: 'prekeys', remaining: 3 })).toEqual({ type: 'prekeys', remaining: 3 });
  expect(parse({ type: 'typing', from: 'bob', extra: 1 })).toEqual({ type: 'typing', from: 'bob' });
  expect(parse({ type: 'error', error: 'rate_limited' })).toEqual({
    type: 'error',
    error: 'rate_limited',
  });
  const wrong = [
    { ...message, from: 'Bob from support' },
    { ...message, from: ['bob'] },
    { ...message, payload: undefined },
    { ...message, id: 1 },
    { type: 'queued' },
    { type: 'prekeys', remaining: '3' },
    { type: 'error' },
    { type: 'typing' },
    { type: 'typing', from: 'Bob from support' },
    { type: 'toString' },
    null,
  ];
  for (const value of wrong) expect(parse(value)).toBeUndefined();
});

it('content that is not known is unsupported, and never an error', () => {
  const unsupported = { type: 'unsupported' };
  for (const json of ['', '{', 'null', '[]', '"text"', '{"type":"text"}', '{"type":"toString"}']) {
    expect(decodeContent(json)).toEqual(unsupported);
  }
  expect(decodeContent('{"type":"receipt","ids":["a",1]}')).toEqual({
    type: 'receipt',
    ids: ['a'],
  });
});

const ID = 'ab'.repeat(16);
const IN = { group: ID, head: 'cd'.repeat(32) };
const VALID: Content[] = [
  { type: 'text', text: 'Hi', replyTo: ID, isForwarded: true },
  { type: 'text', text: 'Hi', id: ID, in: IN },
  { type: 'read', ids: [ID] },
  { type: 'edit', id: ID, text: 'Hi', version: 1 },
  { type: 'delete', id: `bob:${ID}`, in: IN },
  { type: 'reaction', id: ID, emoji: '👩‍👩‍👧' },
  { type: 'reaction', id: ID, emoji: null },
  { type: 'pin', id: ID, isPinned: true },
  { type: 'contact', action: 'request' },
  { type: 'profile', name: 'Ada', about: '' },
  { type: 'group-sync', group: ID },
  { type: 'group-log', group: ID, changes: [{ body: '{}', signature: 'AA==' }] },
];

it('content that this version writes can be read again', () => {
  for (const content of VALID) expect(decodeContent(encodeContent(content))).toEqual(content);
});

it('content from a faulty or hostile app is refused', () => {
  const wrong = [
    { type: 'text', text: 'For a group', in: { group: ID, head: 'x' }, id: ID },
    { type: 'text', text: 'For a group', in: null },
    { type: 'text', text: 'Without an ID', in: IN },
    { type: 'edit', id: ID, text: 'Hi', version: 0 },
    { type: 'edit', id: ID, text: 'Hi', version: 1.5 },
    { type: 'edit', id: 'x', text: 'Hi', version: 1 },
    { type: 'delete', id: `BOB:${ID}` },
    { type: 'delete', id: [ID] },
    { type: 'reaction', id: ID, emoji: 'Pay me' },
    { type: 'reaction', id: ID, emoji: '👍👍' },
    { type: 'reaction', id: ID },
    { type: 'pin', id: ID, isPinned: 'yes' },
    { type: 'contact', action: 'block' },
    { type: 'profile', name: 'Ada' },
    { type: 'group-sync', group: '../x' },
    { type: 'group-log', group: ID, changes: {} },
    { type: 'group-log', group: ID, changes: Array(101).fill({ body: '', signature: '' }) },
  ];
  for (const value of wrong) {
    expect(decodeContent(JSON.stringify(value)), JSON.stringify(value)).toEqual({
      type: 'unsupported',
    });
  }
});

it('names cannot hide characters, turn text around or fill the screen', () => {
  const read = (name: string) =>
    decodeContent(JSON.stringify({ type: 'profile', name, about: '' }));
  expect(read('  a\u202eb\n\u200bc ')).toMatchObject({ name: 'a b c' });
  expect(read('x'.repeat(5000))).toMatchObject({ name: 'x'.repeat(48) });
});

it('random input never throws', async () => {
  const random = seededRandom(1);
  const samples = [
    '{"type":"text","text":"Hi"}',
    '{"type":"receipt","ids":["00","ff"]}',
    '{"type":"message","id":"a","from":"bob","payload":"AA=="}',
    '{"type":"prekeys","remaining":3}',
    // Without the padding, where most changes would land otherwise.
    ...VALID.map((content) => encodeContent(content).trimEnd()),
  ];
  for (let round = 0; round < 5000; round++) {
    const characters = Array.from(samples[round % samples.length] ?? '');
    for (let change = 0; change < 3; change++) {
      const at = Math.floor(random() * characters.length);
      characters[at] = String.fromCharCode(Math.floor(random() * 128));
    }
    const input = characters.join('');
    decodeContent(input);
    parseServerMessage(input);
    if (round % 50 === 0) await openChanges([{ body: input, signature: input }]);
  }
});
