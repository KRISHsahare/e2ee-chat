/** The code that reads data from the server and from other users. */
import { expect, it } from 'vitest';
import { seededRandom } from '../../../packages/crypto/src/test-helpers.ts';
import { parseServerMessage } from '../src/client/connection.ts';
import { decodeContent } from '../src/client/content.ts';

it('server messages are accepted only in the documented form', () => {
  const parse = (value: unknown) => parseServerMessage(JSON.stringify(value));
  const message = { type: 'message', id: 'a', from: 'bob', payload: 'AA==' };
  expect(parse({ ...message, queuedAt: 1 })).toEqual(message);
  expect(parse({ type: 'prekeys', remaining: 3 })).toEqual({ type: 'prekeys', remaining: 3 });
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

it('random input never throws', () => {
  const random = seededRandom(1);
  const samples = [
    '{"type":"text","text":"Hi"}',
    '{"type":"receipt","ids":["00","ff"]}',
    '{"type":"message","id":"a","from":"bob","payload":"AA=="}',
    '{"type":"prekeys","remaining":3}',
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
  }
});
