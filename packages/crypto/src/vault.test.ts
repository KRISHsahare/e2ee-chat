import { describe, expect, it } from 'vitest';
import { utf8 } from './bytes.ts';
import { DecryptionError } from './errors.ts';
import { hex, isSameKey } from './test-helpers.ts';
import { changePassphrase, createVault, deriveWrappingKey, openVault } from './vault.ts';

const PASSPHRASE = 'four quiet green kettles';

it('derives the key that RFC 7914 expects', async () => {
  // Section 11, first vector. The key is the first 32 of its 64 bytes.
  const expected = await crypto.subtle.importKey(
    'raw',
    hex('55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc'),
    'AES-GCM',
    false,
    ['unwrapKey'],
  );
  const derived = await deriveWrappingKey('passwd', utf8('salt'), 1);
  const algorithm = { name: 'AES-GCM', iv: new Uint8Array(12) };
  const secret = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
  const wrapped = await crypto.subtle.wrapKey('raw', secret, derived, algorithm);
  const opened = await crypto.subtle.unwrapKey(
    'raw',
    wrapped,
    expected,
    algorithm,
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  );
  expect(await isSameKey(secret, opened)).toBe(true);
});

describe('the vault key', () => {
  it('opens with the passphrase only, and cannot be exported', async () => {
    const { key, wrapped } = await createVault(PASSPHRASE);
    const opened = await openVault(PASSPHRASE, wrapped);
    expect(await isSameKey(key, opened)).toBe(true);
    for (const one of [key, opened]) {
      expect(one.extractable).toBe(false);
      await expect(crypto.subtle.exportKey('raw', one)).rejects.toThrow();
    }
    for (const wrong of ['', 'four quiet green kettle', PASSPHRASE.toUpperCase()]) {
      await expect(openVault(wrong, wrapped)).rejects.toThrow(DecryptionError);
    }
    expect(wrapped.rounds).toBeGreaterThanOrEqual(600_000);
  });

  it('is random, also for the same passphrase', async () => {
    const [a, b] = [await createVault(PASSPHRASE), await createVault(PASSPHRASE)];
    expect(await isSameKey(a.key, b.key)).toBe(false);
    expect(a.wrapped.salt).not.toEqual(b.wrapped.salt);
  });

  it('opens however the keyboard encodes a letter', async () => {
    const { wrapped } = await createVault('caf\u00e9 in the morning');
    await expect(openVault('cafe\u0301 in the morning', wrapped)).resolves.toBeDefined();
  });

  it('refuses anything that was changed', async () => {
    const { wrapped } = await createVault(PASSPHRASE);
    const flip = (bytes: Uint8Array<ArrayBuffer>) =>
      bytes.map((byte, index) => (index === 3 ? byte ^ 1 : byte));
    const changed = [
      { ...wrapped, salt: flip(wrapped.salt) },
      { ...wrapped, iv: flip(wrapped.iv) },
      { ...wrapped, wrappedKey: flip(wrapped.wrappedKey) },
      { ...wrapped, wrappedKey: wrapped.wrappedKey.slice(1) },
      { ...wrapped, rounds: wrapped.rounds - 1 },
      { ...wrapped, rounds: 4_000_000_000 },
    ];
    for (const one of changed) {
      await expect(openVault(PASSPHRASE, one)).rejects.toThrow(DecryptionError);
    }
  });

  it('stays the same with a new passphrase, and the old one stops working', async () => {
    const { key, wrapped } = await createVault(PASSPHRASE);
    await expect(changePassphrase('wrong', 'x', wrapped)).rejects.toThrow(DecryptionError);
    const next = await changePassphrase(PASSPHRASE, 'seven loud red teapots', wrapped);
    expect(await isSameKey(key, await openVault('seven loud red teapots', next))).toBe(true);
    await expect(openVault(PASSPHRASE, next)).rejects.toThrow(DecryptionError);
  });
});
