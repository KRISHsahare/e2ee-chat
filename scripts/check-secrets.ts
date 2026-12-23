/**
 * Fails if a secret or a database is in the working files or anywhere in the git history, including
 * commit messages.
 * Run: npm run check:secrets
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const FORBIDDEN_PATHS =
  /(^|\/)\.env(\.(?!example$)[^/]*)?$|\.(db|db-shm|db-wal|sqlite3?|pem|key|p12)$/i;
const SQLITE_HEADER = 'SQLite format 3\0';
const SECRETS: Record<string, RegExp> = {
  'a private key': /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  'an AWS key': /\bAKIA[0-9A-Z]{16}\b/,
  'a GitHub token': /\b(gh[opsur]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{50})/,
  'an npm token': /\bnpm_[A-Za-z0-9]{36}\b/,
  'a Google key': /\bAIza[0-9A-Za-z_-]{35}/,
  'a Slack token': /\bxox[abprs]-[0-9A-Za-z-]{10}/,
  'an API key': /\bsk-[A-Za-z0-9_-]{20}/,
  'a JSON Web Token': /\beyJ[\w-]{15,}\.eyJ[\w-]{15,}\./,
};

const git = (args: string[], input?: string) =>
  execFileSync('git', args, { input, maxBuffer: 2 ** 30 });

const problems = new Set<string>();

function check(path: string, content: Buffer): void {
  if (FORBIDDEN_PATHS.test(path)) problems.add(`${path}: this kind of file must not be committed`);
  const text = content.toString('latin1');
  if (text.startsWith(SQLITE_HEADER)) problems.add(`${path}: is a database`);
  checkText(path, text);
}

function checkText(path: string, text: string): void {
  for (const [name, pattern] of Object.entries(SECRETS)) {
    if (pattern.test(text)) problems.add(`${path}: contains ${name}`);
  }
}

if (git(['rev-parse', '--is-shallow-repository']).toString().trim() === 'true') {
  throw new Error('This clone has no full history. Run: git fetch --unshallow');
}

// Tracked files and new ones, but not ignored ones.
const files = git(['ls-files', '-co', '--exclude-standard', '-z']).toString().split('\0');
for (const file of files) {
  // Deleted files are still listed, and so are folders with a git repository of their own.
  if (file && statSync(file, { throwIfNoEntry: false })?.isFile()) check(file, readFileSync(file));
}

const messages = git(['log', '--all', '--format=%H%n%B%x00']).toString('latin1').split('\0');
for (const message of messages) {
  checkText(`message of commit ${message.trim().slice(0, 7)}`, message);
}

// Every object that any branch or tag has ever contained, with its path.
const objects = git(['rev-list', '--all', '--objects']).toString().trim().split('\n');
const paths = new Map(
  objects.map((line) => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)]),
);
const ids = objects.filter((line) => line.includes(' ')).map((line) => line.split(' ')[0]);
const output = git(['cat-file', '--batch'], ids.join('\n'));
let blobs = 0;
for (let offset = 0; offset < output.length;) {
  const headerEnd = output.indexOf('\n', offset);
  const [id = '', type, size] = output.toString('latin1', offset, headerEnd).split(' ');
  const end = headerEnd + 1 + Number(size);
  if (type === 'blob') {
    blobs += 1;
    check(paths.get(id) ?? id, output.subarray(headerEnd + 1, end));
  }
  offset = end + 1;
}

console.log(
  `Checked ${String(files.length - 1)} files and ${String(blobs)} versions in the history.`,
);
for (const problem of problems) console.error(problem);
if (problems.size > 0) process.exit(1);
