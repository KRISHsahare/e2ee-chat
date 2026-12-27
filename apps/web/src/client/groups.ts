/**
 * The rules of groups, without storage or network. A group is a list of signed changes, each naming
 * the one before it, so every member works out the same members and administrators by themselves.
 * The server knows nothing about it. See docs/PROTOCOL.md.
 */
import { openGroupChange, signGroupChange } from '@e2ee-chat/crypto';
import { LIMITS as TEXT, type SignedChange, cleanLine } from './content.ts';
import { fromBase64, toBase64, toHex } from './encoding.ts';
import { isUsername } from './username.ts';

/**
 * The kind of a group is fixed by its first change, and all others have to name the same one. Apps
 * from before kind 2 ignore such groups completely, instead of seeing other members than everyone
 * else. That is what would happen if the limit of kind 1 were raised.
 */
export type GroupVersion = 1 | 2;
export const MAX_MEMBERS: Record<GroupVersion, number> = { 1: 20, 2: 50 };
/** The newest kind that this app understands. Contacts are told. */
export const NEWEST_GROUP: GroupVersion = 2;

/** Whether someone can be invited. Apps that say nothing are from before there were kinds. */
export const understandsGroup = ({ groups = 1 }: { groups?: number }, version: GroupVersion) =>
  groups >= version;
/** Enough for years. It stops a member from filling everyone's storage. */
export const MAX_CHANGES = 1000;
const MAX_BODY_LENGTH = 2000;

/** The public keys of a member, in base64. They never change. */
export interface MemberKeys {
  identityKey: string;
  signingKey: string;
}

export type GroupAction =
  | { do: 'create'; name: string; about: string; keys: MemberKeys; nonce: string }
  | { do: 'invite'; user: string; keys: MemberKeys }
  | { do: 'join' }
  /** Also turns down an invitation. */
  | { do: 'leave' }
  /** Also takes back an invitation. */
  | { do: 'remove'; user: string }
  | { do: 'role'; user: string; isAdmin: boolean }
  | { do: 'info'; name: string; about: string };

interface ChangeBody {
  v: GroupVersion;
  /** Null in the first change, because the ID is made from its hash. */
  group: string | null;
  number: number;
  /** The hash of the change before. */
  prev: string | null;
  by: string;
  /** The signing key of the author, in base64. */
  key: string;
  action: GroupAction;
}

/** A change whose signature was checked. Whether its author was allowed to do it is not known yet. */
export interface Change extends SignedChange {
  hash: string;
  content: ChangeBody;
}

export interface Member extends MemberKeys {
  hasJoined: boolean;
  /** The change that made them an administrator. Lower is more senior. Null for others. */
  adminSince: number | null;
  /** The change that invited them. */
  since: number;
}

export interface GroupState {
  id: string;
  version: GroupVersion;
  name: string;
  about: string;
  members: ReadonlyMap<string, Member>;
  /** The newest change, and its position. */
  head: string;
  number: number;
}

export interface GroupView extends GroupState {
  /** The changes that count, oldest first. */
  path: Change[];
  /** Before what counts from other branches. New changes build on this. */
  chain: GroupState;
}

/** Writes and signs the next change. Undefined if the rules do not allow it. */
export async function makeChange(
  state: GroupState | null,
  by: { username: string; signingKey: string; signingPrivateKey: CryptoKey },
  action: GroupAction,
  /** Only for a new group. */
  version: GroupVersion = 1,
): Promise<{ change: Change; state: GroupState } | undefined> {
  const content: ChangeBody = {
    v: state?.version ?? version,
    group: state?.id ?? null,
    number: state ? state.number + 1 : 0,
    prev: state?.head ?? null,
    by: by.username,
    key: by.signingKey,
    action,
  };
  const body = JSON.stringify(content);
  const { signature, hash } = await signGroupChange(by.signingPrivateKey, body);
  const change = { body, signature: toBase64(signature), hash: toHex(hash), content };
  const next = apply(state, change);
  return next && { change, state: next };
}

/** Checks the form and signature of changes. Those that are not valid are left out. */
export async function openChanges(changes: SignedChange[]): Promise<Change[]> {
  const opened = await Promise.all(changes.map(openChange));
  return opened.filter((change) => change !== undefined);
}

async function openChange({ body, signature }: SignedChange): Promise<Change | undefined> {
  const content = parseBody(body);
  if (!content) return undefined;
  try {
    const hash = await openGroupChange(fromBase64(content.key), body, fromBase64(signature));
    return { body, signature, hash: toHex(hash), content };
  } catch {
    return undefined; // The key or the signature is not valid.
  }
}

/**
 * Adds changes to those already known, and leaves out all that the rules do not allow. So nobody can
 * fill the list with changes of their own making.
 *
 * "hasGap" says that something built on a change we do not know. Then the whole list is needed.
 */
export function mergeChanges(
  id: string,
  known: Change[],
  added: Change[],
): { changes: Change[]; hasGap: boolean } {
  const knownHashes = new Set(known.map(({ hash }) => hash));
  const all = new Map([...known, ...added].map((change) => [change.hash, change]));
  const states = new Map<string, GroupState>();
  const changes: Change[] = [];
  let room = MAX_CHANGES - known.length;
  let hasGap = false;
  // In this order, a change always comes after the one it builds on.
  for (const change of [...all.values()].sort((a, b) => a.content.number - b.content.number)) {
    const { prev } = change.content;
    if (prev === null && !change.hash.startsWith(id)) continue;
    const parent = prev === null ? null : states.get(prev);
    if (parent === undefined) {
      if (prev !== null && !all.has(prev)) hasGap = true;
      continue;
    }
    const state = apply(parent, change);
    if (!state || (!knownHashes.has(change.hash) && room-- <= 0)) continue;
    states.set(change.hash, state);
    changes.push(change);
  }
  return { changes, hasGap };
}

/**
 * Works out the state of a group. The result depends only on which changes are known, never on the
 * order in which they arrived. Undefined if the first change is missing.
 *
 * Two people can change a group at the same moment. Then there are two branches, and the one with
 * the more senior administrator counts, or else the one with the lower hash. So someone who was
 * removed cannot undo it by starting a branch from before.
 *
 * The other branch does not count, except for one thing: whoever was removed there, or left there,
 * is out. It is safer to leave someone out until their administrator repeats an invitation than
 * to go on writing to someone who was removed.
 *
 * In kind 2, whoever accepted their invitation there is in as well. Nobody else can object to that,
 * and otherwise all but one would have to accept again when many do it at the same moment.
 */
export function viewGroup(id: string, changes: Change[]): GroupView | undefined {
  const children = Map.groupBy(changes, ({ content }) => content.prev);
  const first = children.get(null)?.find(({ hash }) => hash.startsWith(id));
  const start = first && apply(null, first);
  if (!start) return undefined;

  interface Branch {
    state: GroupState;
    path: Change[];
    authors: Set<string>;
    /** Who was removed, or left, in branches that do not count, and where those began. */
    outs: { user: string; by: string; from: number }[];
    /** Who accepted an invitation there. */
    ins: { user: string; key: string; from: number }[];
  }
  const follow = (change: Change, state: GroupState): Branch => {
    const options = (children.get(change.hash) ?? []).flatMap((child) => {
      const next = apply(state, child);
      return next ? [{ child, branch: follow(child, next) }] : [];
    });
    const seniority = ({ branch }: { branch: Branch }) =>
      Math.min(...Array.from(branch.authors, (name) => rank(state, name)));
    options.sort(
      (a, b) => compare(seniority(a), seniority(b)) || (a.child.hash < b.child.hash ? -1 : 1),
    );
    const best = options[0]?.branch;
    const from = state.number;
    const outs = best?.outs ?? [];
    const ins = best?.ins ?? [];
    for (const { branch } of options.slice(1)) {
      for (const { user, by } of branch.outs) outs.push({ user, by, from });
      for (const { user, key } of branch.ins) ins.push({ user, key, from });
      for (const { content } of branch.path) {
        const { action, by, key } = content;
        if (action.do === 'remove') outs.push({ user: action.user, by, from });
        if (action.do === 'leave') outs.push({ user: by, by, from });
        if (action.do === 'join') ins.push({ user: by, key, from });
      }
    }
    const authors = new Set(options.flatMap(({ branch }) => [...branch.authors]));
    authors.add(change.content.by);
    // Built backwards, because the end is known first.
    const path = best?.path ?? [];
    path.push(change);
    return { state: best?.state ?? state, path, authors, outs, ins };
  };

  const { state: chain, path, outs, ins } = follow(first, start);
  path.reverse();

  const members = new Map(chain.members);
  for (const { user, key, from } of chain.version === 2 ? ins : []) {
    const member = chain.members.get(user);
    // Not with other keys, which someone else could have invited in their name there. And not if
    // they were removed and invited again since, because that needs a new answer.
    if (member?.signingKey === key && member.since <= from)
      members.set(user, { ...member, hasJoined: true });
  }
  for (const { user, by, from } of outs) {
    const member = chain.members.get(user);
    // Someone who is no longer an administrator could otherwise still remove people, in a branch
    // that pretends to be from before.
    const isAllowed = by === user || isAdmin(chain, by);
    // Invited again since, by someone who knew.
    if (member && member.since <= from && isAllowed && rank(chain, by) <= rank(chain, user)) {
      members.delete(user);
    }
  }
  return { ...chain, members, path, chain };
}

const compare = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);

const rank = (state: GroupState, name: string) => state.members.get(name)?.adminSince ?? Infinity;

export function isAdmin(state: GroupState, name: string): boolean {
  const member = state.members.get(name);
  return member !== undefined && member.hasJoined && member.adminSince !== null;
}

/** Whether someone may remove another member, or take away their role. */
export const outranks = (state: GroupState, name: string, other: string) =>
  isAdmin(state, name) && rank(state, name) < rank(state, other);

/** The state after a change, or undefined if the change is not allowed. */
export function apply(state: GroupState | null, change: Change): GroupState | undefined {
  const { hash, content } = change;
  const { action, by, number } = content;

  if (action.do === 'create') {
    if (state || number !== 0 || content.prev !== null || content.group !== null) return undefined;
    if (action.keys.signingKey !== content.key) return undefined;
    const creator = { ...action.keys, hasJoined: true, adminSince: 0, since: 0 };
    const { name, about } = action;
    return {
      id: hash.slice(0, 32),
      version: content.v,
      name,
      about,
      members: new Map([[by, creator]]),
      head: hash,
      number,
    };
  }

  if (!state || content.group !== state.id || content.v !== state.version) return undefined;
  if (content.prev !== state.head || number !== state.number + 1) return undefined;
  const author = state.members.get(by);
  if (author?.signingKey !== content.key) return undefined;
  const members = new Map(state.members);
  const next = { ...state, members, head: hash, number };

  switch (action.do) {
    case 'join':
      if (author.hasJoined) return undefined;
      members.set(by, { ...author, hasJoined: true });
      return next;
    case 'leave': {
      members.delete(by);
      // A group is never without an administrator: the member who has been there longest follows.
      const others = [...members].filter(([, { hasJoined }]) => hasJoined);
      const oldest = others.reduce<(typeof others)[number] | undefined>(
        (first, other) => (first && first[1].since <= other[1].since ? first : other),
        undefined,
      );
      if (oldest && !others.some(([, { adminSince }]) => adminSince !== null)) {
        members.set(oldest[0], { ...oldest[1], adminSince: number });
      }
      return next;
    }
  }

  if (!isAdmin(state, by)) return undefined;
  if (action.do === 'info') return { ...next, name: action.name, about: action.about };
  const target = state.members.get(action.user);
  switch (action.do) {
    case 'invite':
      if (target || members.size >= MAX_MEMBERS[state.version]) return undefined;
      members.set(action.user, {
        ...action.keys,
        hasJoined: false,
        adminSince: null,
        since: number,
      });
      return next;
    case 'remove':
      if (!target || !outranks(state, by, action.user)) return undefined;
      members.delete(action.user);
      return next;
    case 'role':
      if (!target?.hasJoined || (target.adminSince !== null) === action.isAdmin) return undefined;
      if (!action.isAdmin && !outranks(state, by, action.user)) return undefined;
      members.set(action.user, { ...target, adminSince: action.isAdmin ? number : null });
      return next;
  }
}

/** Reads the body of a change, which another user wrote. Undefined if it is not valid. */
function parseBody(body: string): ChangeBody | undefined {
  if (body.length > MAX_BODY_LENGTH) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const { v, group, number, prev, by, key, action } = value as Record<string, unknown>;
  const parsed = parseAction(action);
  if ((v !== 1 && v !== 2) || !parsed || !isName(by) || typeof key !== 'string') return undefined;
  if (typeof number !== 'number' || !Number.isSafeInteger(number)) return undefined;
  if (
    (group !== null && typeof group !== 'string') ||
    (prev !== null && typeof prev !== 'string')
  ) {
    return undefined;
  }
  return { v, group, number, prev, by, key, action: parsed };
}

function parseAction(value: unknown): GroupAction | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const action = value as Record<string, unknown>;
  const { user, name, about } = action;
  const keys = parseKeys(action['keys']);
  switch (action['do']) {
    case 'join':
    case 'leave':
      return { do: action['do'] };
    case 'remove':
      return isName(user) ? { do: 'remove', user } : undefined;
    case 'role': {
      const { isAdmin: makesAdmin } = action;
      if (!isName(user) || typeof makesAdmin !== 'boolean') return undefined;
      return { do: 'role', user, isAdmin: makesAdmin };
    }
    case 'invite':
      return isName(user) && keys ? { do: 'invite', user, keys } : undefined;
    case 'info':
    case 'create': {
      if (!isLine(name, TEXT.name) || name === '' || !isLine(about, TEXT.about)) return undefined;
      if (action['do'] === 'info') return { do: 'info', name, about };
      const { nonce } = action;
      return keys && typeof nonce === 'string'
        ? { do: 'create', name, about, keys, nonce }
        : undefined;
    }
    default:
      return undefined;
  }
}

function parseKeys(value: unknown): MemberKeys | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { identityKey, signingKey } = value as Record<string, unknown>;
  if (!isKey(identityKey) || !isKey(signingKey)) return undefined;
  return { identityKey, signingKey };
}

/** 65 bytes in base64. */
const isKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9+/]{87}=$/.test(value);
const isName = (value: unknown): value is string => typeof value === 'string' && isUsername(value);
/** Refused rather than cleaned, because everyone has to see the same. */
const isLine = (value: unknown, maxLength: number): value is string =>
  typeof value === 'string' && cleanLine(value, maxLength) === value;
