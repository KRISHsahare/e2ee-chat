import { expect, it } from 'vitest';
import { cleanRecoveryCode, openBackup, sealBackup } from './backup.ts';
import { fromUtf8, utf8 } from './bytes.ts';
import { DecryptionError, InvalidMessageError } from './errors.ts';

const CONTENT = 'All my messages';

it('opens with the code only, however it is typed', async () => {
  const { code, file } = await sealBackup(utf8(CONTENT));
  expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
  expect(new TextDecoder().decode(file)).not.toContain(CONTENT);
  const sloppy = ` ${code.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o')}\n`;
  for (const typed of [code, sloppy, code.replaceAll('1', 'l')]) {
    expect(fromUtf8(await openBackup(typed, file))).toBe(CONTENT);
  }
  const other = await sealBackup(utf8(CONTENT));
  expect(other.code).not.toBe(code);
  for (const wrong of [other.code, code.slice(1), `${code}0`, '', code.replace(/^./, 'U')]) {
    await expect(openBackup(wrong, file)).rejects.toThrow(DecryptionError);
  }
});

it('refuses a file that was changed in any place, cut, or is something else', async () => {
  const { code, file } = await sealBackup(utf8(CONTENT));
  for (const index of file.keys()) {
    const changed = file.map((byte, at) => (at === index ? byte ^ 1 : byte));
    await expect(openBackup(code, changed)).rejects.toThrow();
  }
  await expect(openBackup(code, file.slice(0, -1))).rejects.toThrow(DecryptionError);
  for (const other of [new Uint8Array(), utf8('PK something else entirely'), file.slice(0, 40)]) {
    await expect(openBackup(code, other)).rejects.toThrow(InvalidMessageError);
  }
});

it('only takes complete codes', () => {
  expect(cleanRecoveryCode('oO0iIlL1'.repeat(4))).toBe('00011111'.repeat(4));
  expect(cleanRecoveryCode('A'.repeat(31))).toBeUndefined();
  expect(cleanRecoveryCode('Ü'.repeat(32))).toBeUndefined();
});
