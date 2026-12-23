import { describe, expect, it } from 'vitest';
import {
  attachmentId,
  createAttachmentToken,
  openAttachment,
  paddedSize,
  sealAttachment,
  sealedSize,
} from './attachment.ts';
import type { Bytes } from './bytes.ts';
import { DecryptionError } from './errors.ts';

/** Random enough for a test, and without the limit of getRandomValues. */
const random = (length: number): Bytes =>
  new Uint8Array(length).map(() => Math.floor(Math.random() * 256));
const flipped = (bytes: Bytes, index: number): Bytes =>
  bytes.map((byte, at) => (at === index ? byte ^ 1 : byte));

describe('files', () => {
  it('open again, whatever their size', async () => {
    for (const size of [0, 1, 2, 9, 1000, 65_537]) {
      const content = random(size);
      const { key, data } = await sealAttachment(content);
      expect(data).toHaveLength(sealedSize(size));
      expect(await openAttachment(key, data)).toEqual(content);
    }
  });

  it('never have the same key, IV or result twice', async () => {
    const content = random(100);
    const all = await Promise.all(Array.from({ length: 20 }, () => sealAttachment(content)));
    const distinct = (part: (one: (typeof all)[number]) => Bytes) =>
      new Set(all.map((one) => part(one).join())).size;
    expect(distinct(({ key }) => key.secret)).toBe(20);
    expect(distinct(({ data }) => data.slice(0, 12))).toBe(20);
    expect(distinct(({ data }) => data)).toBe(20);
  });

  it('are refused after any change', async () => {
    const { key, data } = await sealAttachment(random(500));
    const other = await sealAttachment(random(500));
    const attempts = {
      'first byte': [key, flipped(data, 0)],
      'ciphertext byte': [key, flipped(data, 100)],
      'last byte': [key, flipped(data, data.length - 1)],
      shorter: [key, data.slice(0, -1)],
      longer: [key, new Uint8Array([...data, 0])],
      empty: [key, new Uint8Array()],
      'another file': [key, other.data],
      'another secret': [{ ...key, secret: other.key.secret }, data],
      'another hash': [{ ...key, hash: other.key.hash }, data],
      // Both sizes are padded to the same length, so only the authentication can tell.
      'another size': [{ ...key, size: 499 }, data],
    } as const;
    for (const [name, [wrongKey, wrongData]] of Object.entries(attempts)) {
      await expect(openAttachment(wrongKey, wrongData), name).rejects.toThrow(DecryptionError);
    }
  });

  it('cannot be swapped even by someone who knows the key and corrects nothing but the data', async () => {
    const { key, data } = await sealAttachment(random(50));
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', flipped(data, 20)));
    await expect(openAttachment({ ...key, hash }, flipped(data, 20))).rejects.toThrow(
      DecryptionError,
    );
  });
});

describe('the padding', () => {
  it('gives the sizes from the paper, at most 12 % more, and few different ones', () => {
    // 9 to 10 is the worst case that the paper names.
    expect([1, 2, 8, 9, 10, 11].map(paddedSize)).toEqual([2, 2, 8, 10, 10, 12]);
    const seen = new Set<number>();
    for (let size = 2; size < 30_000_000; size = Math.ceil(size * 1.0007) + 1) {
      const padded = paddedSize(size);
      expect(padded).toBeGreaterThanOrEqual(size);
      expect(padded / size).toBeLessThan(1.12);
      expect(paddedSize(padded)).toBe(padded);
      seen.add(padded);
    }
    expect(seen.size).toBeLessThan(500);
  });
});

it('the ID on the server is the hash of the token', async () => {
  const { token, id } = await createAttachmentToken();
  expect(token).toHaveLength(32);
  expect(id).toEqual(await attachmentId(token));
  expect(id).not.toEqual(token);
  expect((await createAttachmentToken()).token).not.toEqual(token);
});
