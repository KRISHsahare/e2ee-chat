import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

// In two parts, so that this file does not contain a secret itself.
const SECRET = 'AKIA' + 'A'.repeat(16);

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'check-secrets-'));
  git('init', '--quiet');
  commit('First');
});
afterEach(() => {
  rmSync(folder, { recursive: true });
});

function git(...args: string[]): void {
  const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com'];
  const { status, stderr } = spawnSync('git', [...identity, ...args], { cwd: folder });
  if (status !== 0) throw new Error(stderr.toString());
}
function commit(message: string): void {
  git('add', '--all');
  git('commit', '--quiet', '--allow-empty', '--no-gpg-sign', '-m', message);
}
function check() {
  const script = join(import.meta.dirname, 'check-secrets.ts');
  const { status, stderr } = spawnSync(process.execPath, [script], { cwd: folder });
  return { status, problems: stderr.toString() };
}

it('accepts a clean repository, also with another one inside', () => {
  writeFileSync(join(folder, 'notes.txt'), 'Nothing special');
  commit('Notes');
  git('init', '--quiet', 'nested');
  expect(check()).toEqual({ status: 0, problems: '' });
});

it('finds a secret in a file, even after it was deleted', () => {
  writeFileSync(join(folder, 'notes.txt'), SECRET);
  expect(check()).toMatchObject({ status: 1 });
  commit('Notes');
  rmSync(join(folder, 'notes.txt'));
  commit('Remove notes');
  const { status, problems } = check();
  expect(status).toBe(1);
  expect(problems).toContain('notes.txt: contains an AWS key');
  // Starts git many times, which is slow while other tests run.
}, 20_000);

it('finds a secret in a commit message', () => {
  commit(`Use ${SECRET}`);
  const { status, problems } = check();
  expect(status).toBe(1);
  expect(problems).toMatch(/message of commit \w{7}: contains an AWS key/);
});

it('finds a database under any name', () => {
  writeFileSync(join(folder, 'notes.txt'), 'SQLite format 3\0');
  expect(check().problems).toContain('notes.txt: is a database');
});
