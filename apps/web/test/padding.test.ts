/** The server may only see which of seven sizes a message has. See docs/MESSAGE_PADDING_DESIGN.md. */
import { describe, expect, it } from 'vitest';
import { seededRandom } from '../../../packages/crypto/src/test-helpers.ts';
import { type Content, decodeContent, encodeContent } from '../src/client/content.ts';
import { onTwoDevices } from './devices.ts';
import {
  SIZES,
  befriend,
  connect,
  contentSizeOf,
  db,
  eventually,
  messageWith,
  online,
  open,
  settled,
  startNetwork,
  textsOf,
} from './network.ts';
import { itPlain } from './passphrase.ts';

startNetwork({ devicesPerUser: 3 });

const bytesOf = (text: string) => new TextEncoder().encode(text).length;
const text = (value: string): Content => ({ type: 'text', text: value });
/** Without the text, the JSON has 25 bytes. */
const EMPTY = bytesOf(JSON.stringify(text('')));

describe('content', () => {
  it.each([
    ['letters', 'x', 1],
    ['ü', 'ü', 2],
    ['emoji', '👍', 4],
  ])('of %s gets the next size, counted in bytes', (_, letter, bytes) => {
    for (const [index, size] of SIZES.entries()) {
      const count = Math.floor((size - EMPTY) / bytes);
      const rest = 'x'.repeat(size - EMPTY - count * bytes);
      const full = letter.repeat(count) + rest;
      expect(bytesOf(encodeContent(text(full)))).toBe(size);
      expect(bytesOf(encodeContent(text(full.slice(letter.length))))).toBe(size);
      const next = SIZES[index + 1];
      if (next) expect(bytesOf(encodeContent(text(`${full}x`)))).toBe(next);
      else expect(() => encodeContent(text(`${full}x`))).toThrow(RangeError);
    }
  });

  it('includes the list of devices in its size', () => {
    const list = { number: 1, hash: 'A'.repeat(43) + '=' };
    expect(bytesOf(encodeContent(text('x'.repeat(400)), list))).toBe(512);
    expect(bytesOf(encodeContent(text('x'.repeat(480)), list))).toBe(1024);
  });

  it('keeps the spaces that someone typed, and can be read without padding', () => {
    const typed = text('  two before and three after   ');
    expect(decodeContent(encodeContent(typed))).toEqual(typed);
    expect(decodeContent(JSON.stringify(typed))).toEqual(typed);
  });
});

describe('every kind of text', () => {
  const samples: [string, string][] = [
    ['nothing', ''],
    ['one letter', 'k'],
    ['a usual message', 'Are you coming tomorrow? I will be at the station at half past nine.'],
    ['accents, joined and separate', 'Größe café cafe\u0301 naïve'],
    ['emoji made of several', '👨‍👩‍👧‍👦👍🏽🇮🇳❤️'],
    ['many languages', 'नमस्ते 你好 こんにちは مرحبا שלום Привет สวัสดี 안녕하세요 Ολα'],
    ['quotes, breaks and zero bytes', '"\\ \n\r\t\0 {"type":"text"}'],
    ['half of an emoji', '\ud83d'],
    ['31,000 bytes', 'x'.repeat(31_000 - EMPTY)],
  ];
  it.each(samples)('is the same after padding: %s', (_, value) => {
    const padded = encodeContent(text(value));
    expect(decodeContent(padded)).toEqual(text(value));
    expect(SIZES).toContain(bytesOf(padded));
  });

  it('is the same for 3,000 random texts, and gets the smallest size that fits', () => {
    const random = seededRandom(5);
    const letters = ['a', ' ', '"', '\\', '\n', '\0', 'ü', 'क', '界', 'ع', '👍', '👨‍👩‍👧', '\ud800'];
    const seen = new Set<number>();
    for (let round = 0; round < 3000; round++) {
      // Every size equally often, not mostly the largest.
      const length = Math.floor(2 ** (random() * 11.5));
      const value = Array.from(
        { length },
        () => letters[Math.floor(random() * letters.length)] ?? '',
      ).join('');
      const content = text(value);
      const size = bytesOf(JSON.stringify(content));
      const padded = encodeContent(content);
      expect(decodeContent(padded)).toEqual(content);
      expect(bytesOf(padded)).toBe(SIZES.find((one) => one >= size));
      seen.add(bytesOf(padded));
    }
    expect(seen.size).toBeGreaterThan(5);
  });

  it('costs at most 512 bytes in all, or less than twice the content', () => {
    for (let size = EMPTY; size <= 31_000; size += 7) {
      const padded = bytesOf(encodeContent(text('x'.repeat(size - EMPTY))));
      expect(padded <= 512 || padded < 2 * size).toBe(true);
    }
  });
});

describe('on the server', () => {
  const sizes = () =>
    db
      .prepare('SELECT payload FROM seen')
      .all()
      .map(({ payload }) => contentSizeOf(payload as Uint8Array));

  it('short messages of every kind have the same size', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await alice.client.send('bob', 'Yes');
    await alice.client.send('bob', 'No');
    const { seq } = await messageWith(bob, 'alice', 'No');
    await bob.client.react('alice', seq, '👍');
    await bob.client.markRead('alice');
    await settled(alice, bob);
    expect(sizes().length).toBeGreaterThan(6);
    expect(new Set(sizes())).toEqual(new Set([512]));
  });

  it('the same text twice, and others as long, look different but have one size', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    db.exec('DELETE FROM seen');
    for (const value of ['same', 'same', 'four', 'five']) await alice.client.send('bob', value);
    await eventually(async () => {
      expect(await textsOf(bob, 'alice')).toEqual(['same', 'same', 'four', 'five']);
    });
    await settled(alice, bob);
    const payloads = db
      .prepare('SELECT hex(payload) AS payload FROM seen')
      .all()
      .map(({ payload }) => String(payload));
    // The end is encrypted padding and the tag. Equal ends would show equal keys.
    const ends = payloads.map((payload) => payload.slice(-400));
    expect(new Set(ends).size).toBe(payloads.length);
    expect(payloads.length).toBeGreaterThan(4);
    expect(new Set(sizes())).toEqual(new Set([512]));
  });

  it('short messages in a group have the same size', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    const chat = await alice.client.createGroup('Two', ['bob']);
    await eventually(async () => {
      expect(await bob.client.group(chat)).toMatchObject({ status: 'invited' });
    });
    await bob.client.joinGroup(chat);
    await eventually(async () => {
      const members = (await alice.client.group(chat))?.members ?? [];
      expect(members.every(({ hasJoined }) => hasJoined)).toBe(true);
    });
    await settled(alice, bob);
    db.exec('DELETE FROM seen');
    await alice.client.send(chat, 'Yes');
    await alice.client.send(chat, 'x'.repeat(60));
    await settled(alice, bob);
    expect(sizes().length).toBeGreaterThan(1);
    expect(new Set(sizes())).toEqual(new Set([512]));
  });

  it('the longest text arrives on every device, with all that can come with it', async () => {
    const [us, them] = ['a'.repeat(32), 'b'.repeat(32)];
    const alice = await onTwoDevices(us);
    const bob = await online(them);
    await befriend(alice.first, bob);
    await alice.first.client.setTimer(them, 86_400);
    const first = await alice.first.client.send(them, 'first');
    let longest = 'x'.repeat(31_000);
    for (;;) {
      try {
        await alice.first.client.send(them, longest, {
          replyTo: first.id ?? '',
          isForwarded: true,
        });
        break;
      } catch (error) {
        expect(error).toMatchObject({ message: 'The message is too long' });
        longest = longest.slice(1);
      }
    }
    expect(bytesOf(JSON.stringify(text(longest)))).toBe(31_000);
    await messageWith(bob, us, longest);
    await messageWith(alice.second, them, longest);
  }, 30_000);

  itPlain('a bit that changes in the padding breaks the message, and only this one', async () => {
    const [alice, bob] = [await online('alice'), await online('bob')];
    await befriend(alice, bob);
    await settled(alice, bob);
    await bob.client.close();
    await alice.client.send('bob', 'Yes');
    await eventually(() => {
      expect(db.prepare('SELECT count(*) AS n FROM messages').get()).toEqual({ n: 1 });
    });
    const { payload } = db.prepare('SELECT payload FROM messages').get() as { payload: Uint8Array };
    // The last byte before the tag is a space.
    const at = payload.length - 17;
    payload[at] = (payload[at] ?? 0) ^ 1;
    db.prepare('UPDATE messages SET payload = ?').run(payload);
    const again = await connect(await open('bob'));
    await eventually(async () => {
      const events = await again.client.securityEvents();
      expect(events.map(({ kind }) => kind)).toContain('decryption-failed');
    });
    await alice.client.send('bob', 'No');
    await messageWith(again, 'alice', 'No');
    expect(await textsOf(again, 'alice')).not.toContain('Yes');
  });
});
