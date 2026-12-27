/** People, kinds and times in a search, such as "photos from Anna last week". Fixed rules, no model. */
import type { FileKind } from './content.ts';
import { type ChatMessage, type Person, isIncoming } from './schema.ts';

export interface SearchRules {
  /** Usernames. */
  from?: string[];
  kinds?: FileKind[];
  since?: number;
  /** The first moment that is too late. */
  until?: number;
  /** What is left. Each has to be in the text or the name of the file. */
  words: string[];
}

const KINDS = new Map<string, FileKind>([
  ['photo', 'image'],
  ['picture', 'image'],
  ['image', 'image'],
  ['video', 'video'],
  ['voice message', 'voice'],
  ['audio', 'audio'],
  ['document', 'document'],
  ['file', 'document'],
]);
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS =
  'january february march april may june july august september october november december'.split(
    ' ',
  );
/** Also ordinary words, so they need an "in" or a year. */
const UNCLEAR = ['march', 'may'];
const YEAR = /^20\d\d$/;

/** Undefined if it contains no rule, and is only a text to look for. */
export function readRules(
  query: string,
  people: Pick<Person, 'username' | 'name'>[],
  us: string,
  now: Date,
): SearchRules | undefined {
  const given = query
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);
  const rules: SearchRules = { words: [] };
  for (let at = 0; at < given.length;) {
    const word = given[at] ?? '';
    const person = word === 'from' ? readPerson(given, at + 1, people, us) : undefined;
    if (person) {
      rules.from = [...(rules.from ?? []), ...person.usernames];
      at += 1 + person.length;
      continue;
    }
    const hasIn = ['in', 'on', 'from'].includes(word);
    const time =
      rules.since === undefined ? readTime(given, hasIn ? at + 1 : at, hasIn, now) : undefined;
    if (time) {
      rules.since = time.since.getTime();
      rules.until = time.until.getTime();
      at += time.length + (hasIn ? 1 : 0);
      continue;
    }
    const length = word === 'voice' ? 2 : 1;
    const kind = KINDS.get(
      given
        .slice(at, at + length)
        .join(' ')
        .replace(/s$/, ''),
    );
    if (kind) rules.kinds = [...(rules.kinds ?? []), kind];
    else rules.words.push(word);
    at += kind ? length : 1;
  }
  return rules.from || rules.kinds || rules.since !== undefined ? rules : undefined;
}

/** The longest name that fits. Nobody is meant if there is none, as in "from scratch". */
function readPerson(
  given: string[],
  at: number,
  people: Pick<Person, 'username' | 'name'>[],
  us: string,
): { usernames: string[]; length: number } | undefined {
  if (given[at] === 'me') return { usernames: [us], length: 1 };
  for (let length = Math.min(3, given.length - at); length > 0; length--) {
    // The last one may still be incomplete, because the search runs while someone types.
    const end = at + length === given.length ? '' : ' ';
    const wanted = given.slice(at, at + length).join(' ');
    const fitting = people.filter(({ username, name }) =>
      [username, name].some((one) => ` ${one.toLowerCase()} `.includes(` ${wanted}${end}`)),
    );
    if (fitting.length > 0) return { usernames: fitting.map(({ username }) => username), length };
  }
  return undefined;
}

function readTime(
  given: string[],
  at: number,
  hasIn: boolean,
  now: Date,
): { since: Date; until: Date; length: number } | undefined {
  const [first = '', second = ''] = given.slice(at);
  const [year, month, date] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const days = (start: number, count: number, length: number) => ({
    since: new Date(year, month, start),
    until: new Date(year, month, start + count),
    length,
  });
  const months = (inYear: number, start: number, count: number, length: number) => ({
    since: new Date(inYear, start),
    until: new Date(inYear, start + count),
    length,
  });
  if (first === 'today') return days(date, 1, 1);
  if (first === 'yesterday') return days(date - 1, 1, 1);
  if (first === 'this' || first === 'last') {
    const back = first === 'last' ? 1 : 0;
    // shortcut: weeks start on Monday everywhere, use Intl.Locale once Firefox knows its week.
    if (second === 'week') return days(date - ((now.getDay() + 6) % 7) - 7 * back, 7, 2);
    if (second === 'month') return months(year, month - back, 1, 2);
    if (second === 'year') return months(year - back, 0, 12, 2);
    if (!WEEKDAYS.includes(second) && !MONTHS.includes(second)) return undefined;
    const time = readTime(given, at + 1, true, now);
    return time && { ...time, length: time.length + 1 };
  }
  const weekday = WEEKDAYS.indexOf(first);
  if (weekday >= 0) return days(date - ((now.getDay() - weekday + 7) % 7), 1, 1);
  const named = MONTHS.indexOf(first);
  if (named >= 0 && YEAR.test(second)) return months(Number(second), named, 1, 2);
  if (named >= 0 && (hasIn || !UNCLEAR.includes(first))) {
    return months(named > month ? year - 1 : year, named, 1, 1);
  }
  return hasIn && YEAR.test(first) ? months(Number(first), 0, 12, 1) : undefined;
}

export function fits(message: ChatMessage, rules: SearchRules, us: string): boolean {
  const { status, text, file, sentAt, from, peer } = message;
  if (message.isDeleted || ['event', 'unreadable', 'unsupported'].includes(status)) return false;
  const author = isIncoming(message) ? (from ?? peer) : us;
  const content = `${text}\n${file?.name ?? ''}`.toLowerCase();
  return (
    (rules.from?.includes(author) ?? true) &&
    (!rules.kinds || (file !== undefined && rules.kinds.includes(file.kind))) &&
    sentAt >= (rules.since ?? -Infinity) &&
    sentAt < (rules.until ?? Infinity) &&
    rules.words.every((word) => content.includes(word))
  );
}
