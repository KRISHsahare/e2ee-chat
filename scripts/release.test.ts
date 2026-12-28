import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Lock, findProblems, hashFiles, listPackages } from './release.ts';

const HASH_OF_PAGE = '3660315a9af3df255d8f19ab077e4797822b41488a0e2a04bc6af71213c23274';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'release-'));
  mkdirSync(join(folder, 'assets'));
  writeFileSync(join(folder, 'index.html'), 'page');
  writeFileSync(join(folder, 'assets', 'app.js'), 'script');
  writeFileSync(join(folder, 'assets', 'App.css'), 'style');
});
afterEach(() => {
  rmSync(folder, { recursive: true });
});

function run(...args: string[]) {
  const script = join(import.meta.dirname, 'release.ts');
  const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args]);
  return { status, output: stdout.toString() + stderr.toString() };
}

describe('the list of hashes', () => {
  it('has the format of sha256sum, with the same order on every computer', () => {
    const lines = hashFiles(folder).split('\n');
    expect(lines.map((line) => line.slice(66))).toEqual([
      'assets/App.css',
      'assets/app.js',
      'index.html',
      '',
    ]);
    expect(lines[2]).toBe(`${HASH_OF_PAGE}  index.html`);
  });

  it('accepts the same files', () => {
    expect(findProblems(folder, hashFiles(folder))).toEqual([]);
  });

  it('notices a changed, a missing and an added file', () => {
    const list = hashFiles(folder);
    writeFileSync(join(folder, 'index.html'), 'pagE');
    rmSync(join(folder, 'assets', 'app.js'));
    writeFileSync(join(folder, 'assets', 'extra.js'), 'spy');
    expect(findProblems(folder, list)).toEqual([
      'missing: assets/app.js',
      'changed: index.html',
      'not in the list: assets/extra.js',
    ]);
  });

  it('refuses a list that is empty or damaged, because it would prove nothing', () => {
    expect(() => findProblems(folder, '')).toThrow('not a list of hashes');
    expect(() => findProblems(folder, 'abc  index.html\n')).toThrow('not a list of hashes');
  });

  it('ends with an error, so that a script stops', () => {
    const list = join(folder, '..', `${basename(folder)}.sha256`);
    writeFileSync(list, hashFiles(folder));
    expect(run('verify', folder, list)).toMatchObject({ status: 0 });
    writeFileSync(join(folder, 'index.html'), 'other');
    expect(run('verify', folder, list)).toEqual({ status: 1, output: 'changed: index.html\n' });
    rmSync(list);
  });
});

describe('the list of packages', () => {
  const lock = (packages: Lock['packages']): Lock => ({ packages: { '': {}, ...packages } });

  it('says for each package its licence and whether users get it', () => {
    const packages = listPackages(
      lock({
        'apps/web': { version: '1.0.0' },
        'node_modules/web': { link: true },
        'node_modules/react': { version: '1.0.0', license: 'MIT' },
        'node_modules/a/node_modules/@b/c': { version: '2.0.0', license: 'MPL-2.0', dev: true },
      }),
    );
    expect(packages).toEqual([
      { name: '@b/c', version: '2.0.0', licence: 'MPL-2.0', use: 'build' },
      { name: 'react', version: '1.0.0', licence: 'MIT', use: 'shipped' },
    ]);
  });

  it('stops at a shipped package without a licence or with one nobody checked', () => {
    const shipped = (license: object) =>
      lock({ 'node_modules/x': { version: '1.0.0', ...license } });
    expect(() => listPackages(shipped({}))).toThrow('x@1.0.0 has the licence "none"');
    expect(() => listPackages(shipped({ license: 'GPL-3.0' }))).toThrow(
      'x@1.0.0 has the licence "GPL-3.0"',
    );
  });

  it('stops if one of our own packages would come from the public registry', () => {
    const packages = { 'node_modules/@e2ee-chat/crypto': { version: '2.0.0', license: 'MIT' } };
    expect(() => listPackages(lock(packages))).toThrow('@e2ee-chat/crypto must come from here');
  });

  it('accepts the packages of this project', () => {
    const text = readFileSync(join(import.meta.dirname, '../package-lock.json'), 'utf8');
    const packages = listPackages(JSON.parse(text) as Lock);
    expect(packages.filter(({ use }) => use === 'shipped').map(({ name }) => name)).toEqual(
      expect.arrayContaining(['react', 'express', 'ws', 'zod', 'idb', 'uqr']),
    );
  });
});

it('refuses a tag that is not the version of the packages', () => {
  const { status, output } = run('prepare', folder, 'v0.0.1');
  expect(status).toBe(1);
  expect(output).toContain('v0.0.1');
});
