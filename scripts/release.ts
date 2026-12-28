/**
 * Makes and checks the files that belong to a release. See docs/RELEASE_PROCESS.md.
 *
 *   node scripts/release.ts prepare <folder> [tag]   after a build: hashes, packages, SBOM
 *   node scripts/release.ts verify <folder> <list>   compares a folder with a list of hashes
 */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const WORKSPACES = ['packages/crypto', 'apps/server', 'apps/web'];
/** Licences that allow passing on the package, if its licence text goes along. */
const ALLOWED = ['MIT', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0'];

export interface Lock {
  packages: Record<
    string,
    { version?: string; license?: string; link?: boolean; dev?: boolean; devOptional?: boolean }
  >;
}

/** A hash for each file, in the format of sha256sum. */
export function hashFiles(folder: string): string {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => [path.slice(join(folder, '/').length).replaceAll('\\', '/'), path] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, path]) => `${sha256(readFileSync(path))}  ${name}\n`)
    .join('');
}

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

/** What is different from the list. Unlike sha256sum, this also finds files that were added. */
export function findProblems(folder: string, list: string): string[] {
  const actual = readList(hashFiles(folder));
  const expected = readList(list);
  if (expected.size === 0) throw new Error('This is not a list of hashes');
  const problems = [...expected]
    .filter(([name, hash]) => actual.get(name) !== hash)
    .map(([name]) => `${actual.has(name) ? 'changed' : 'missing'}: ${name}`);
  const added = [...actual.keys()].filter((name) => !expected.has(name));
  return [...problems, ...added.map((name) => `not in the list: ${name}`)];
}

function readList(list: string): Map<string, string> {
  const lines = list.split(/\r?\n/).filter((line) => line !== '');
  return new Map(
    lines.map((line) => {
      const [, hash, name] = /^([0-9a-f]{64}) [ *](.+)$/.exec(line) ?? [];
      if (!hash || !name) throw new Error('This is not a list of hashes');
      return [name, hash];
    }),
  );
}

/** Every package of the lock file. "shipped" ones are in the page or on the server. */
export function listPackages({ packages }: Lock) {
  const list = Object.entries(packages)
    .filter(([path, { link }]) => path.includes('node_modules/') && !link)
    .map(([path, { version = '', license, dev, devOptional }]) => ({
      name: path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length),
      version,
      licence: license ?? 'none',
      use: dev || devOptional ? 'build' : 'shipped',
    }))
    .sort((a, b) => (`${a.name}@${a.version}` < `${b.name}@${b.version}` ? -1 : 1));
  for (const { name, version, licence, use } of list) {
    // Nobody owns our names on npm. A wrong version number would make npm ask for a stranger's.
    if (name.startsWith('@e2ee-chat/')) throw new Error(`${name} must come from here`);
    if (use === 'shipped' && !ALLOWED.includes(licence)) {
      throw new Error(`${name}@${version} has the licence "${licence}". Check it first`);
    }
  }
  return list;
}

function prepare(folder: string, tag?: string): void {
  const versionOf = (path: string) =>
    (JSON.parse(readFileSync(join(ROOT, path, 'package.json'), 'utf8')) as { version: string })
      .version;
  const version = versionOf('.');
  for (const path of WORKSPACES) {
    if (versionOf(path) !== version) throw new Error(`${path} does not have version ${version}`);
  }
  if (tag !== undefined && tag !== `v${version}`) {
    throw new Error(`The tag ${tag} does not belong to version ${version}`);
  }
  const notes = join(ROOT, `docs/RELEASE_v${version}.md`);
  if (!existsSync(notes)) throw new Error(`${notes} is missing`);

  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as Lock;
  const rows = listPackages(lock).map(({ name, version, licence, use }) =>
    [name, version, licence, use].join(','),
  );
  const sbom = execSync('npm sbom --package-lock-only --omit=dev --sbom-format=cyclonedx', {
    cwd: ROOT,
    maxBuffer: 2 ** 26,
  });
  mkdirSync(folder, { recursive: true });
  copyFileSync(notes, join(folder, 'RELEASE_NOTES.md'));
  writeFileSync(join(folder, 'web.sha256'), hashFiles(join(ROOT, 'apps/web/dist')));
  writeFileSync(join(folder, 'packages.csv'), ['name,version,licence,use', ...rows, ''].join('\n'));
  writeFileSync(join(folder, 'packages.cdx.json'), sbom);
}

if (import.meta.main) {
  const [command, folder, extra] = process.argv.slice(2);
  try {
    if (command === 'prepare' && folder) {
      prepare(folder, extra);
    } else if (command === 'verify' && folder && extra) {
      const problems = findProblems(folder, readFileSync(extra, 'utf8'));
      if (problems.length > 0) throw new Error(problems.join('\n'));
      console.log('All files are as in the list');
    } else {
      throw new Error('Use: release.ts prepare <folder> [tag], or verify <folder> <list>');
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
