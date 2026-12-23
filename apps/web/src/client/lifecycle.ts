/** When keys are replaced and deleted. The times are explained in docs/PROTOCOL.md. */
import { expireSkippedKeys } from '@e2ee-chat/crypto';
import type { Session, WriteTransaction } from './schema.ts';

const DAY_MS = 24 * 60 * 60_000;
/** The X3DH specification suggests between a week and a month. */
export const RENEW_PREKEY_MS = 7 * DAY_MS;
/** For messages on their way when their prekey was replaced, or overtaken by later ones. */
export const KEEP_KEYS_MS = 30 * DAY_MS;
/** Longer than anyone uses a prekey, plus some time offline. Older ones are refused. */
export const MAX_PREKEY_AGE_MS = 45 * DAY_MS;
export const MAX_SESSIONS = 5;

/** Saves a session, and ends the least used one if a contact has too many. */
export async function saveSession(tx: WriteTransaction, session: Session): Promise<void> {
  const sessions = tx.objectStore('sessions');
  await sessions.put({ ...session, usedAt: Date.now() });
  // The first is used for sending, on both devices, so it always stays.
  const [first, ...others] = await sessions.index('byPeer').getAll(session.peer);
  const extra = others.length + 1 - MAX_SESSIONS;
  if (!first || extra <= 0) return;
  const unused = others
    .filter(({ id }) => id !== session.id)
    .sort((a, b) => (a.usedAt ?? 0) - (b.usedAt ?? 0))
    .slice(0, extra);
  await endSessions(tx, unused);
  // Otherwise a gap would disappear together with its session.
  const lost = unused.reduce((total, one) => total + missingIn(one), 0);
  if (lost > 0) await sessions.put({ ...first, lostCount: (first.lostCount ?? 0) + lost });
}

/** Deletes sessions, and remembers them, so that their first message cannot start them again. */
export async function endSessions(tx: WriteTransaction, ended: Session[]): Promise<void> {
  for (const { peer, id } of ended) {
    await tx.objectStore('sessions').delete([peer, id]);
    await tx.objectStore('endedSessions').put({ peer, id, endedAt: Date.now() });
  }
}

/** Messages that were skipped in a session and have not arrived since. */
export const missingIn = ({ ratchet, lostCount = 0 }: Session): number =>
  ratchet.skippedKeys.length + lostCount;

/** Deletes keys whose time is over. */
export async function forgetOldKeys(tx: WriteTransaction): Promise<void> {
  const end = Date.now() - KEEP_KEYS_MS;
  const sessions = tx.objectStore('sessions');
  for (const session of await sessions.getAll()) {
    const { ratchet, lostCount = 0 } = session;
    if (ratchet.skippedKeys.length === 0) continue;
    const kept = expireSkippedKeys(ratchet, end);
    const lost = ratchet.skippedKeys.length - kept.skippedKeys.length;
    await sessions.put({ ...session, ratchet: kept, lostCount: lostCount + lost });
  }

  const accounts = tx.objectStore('account');
  const account = await accounts.get('account');
  if (!account) return;
  const previousPrekeys = account.previousPrekeys.filter(({ retiredAt }) => retiredAt >= end);
  if (previousPrekeys.length < account.previousPrekeys.length) {
    await accounts.put({ ...account, previousPrekeys }, 'account');
  }
  // A session that ended before all of our prekeys were made can never be started again.
  const oldest = Math.min(
    ...[account.signedPrekey, ...previousPrekeys].map(({ createdAt }) => createdAt ?? 0),
  );
  const ended = tx.objectStore('endedSessions');
  for (const { peer, id, endedAt } of await ended.getAll()) {
    if (endedAt < oldest) await ended.delete([peer, id]);
  }
}
