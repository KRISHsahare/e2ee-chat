import { type Bytes, concatBytes, utf8 } from './bytes.ts';
import type { PublicIdentity } from './handshake.ts';

const GROUPS_PER_USER = 6;
const BYTES_PER_GROUP = 5;

/**
 * A 60-digit number that both users can compare to check that the server gave them each other's
 * real keys. It is the same for both, and changes if any key or username does.
 */
export async function safetyNumber(
  a: { username: string; identity: PublicIdentity },
  b: { username: string; identity: PublicIdentity },
): Promise<string> {
  const halves = await Promise.all([a, b].map(fingerprint));
  // Sorted, so that it does not matter who is asking.
  return halves.sort().join('');
}

/** 30 digits for one user, about 100 bits. Only the username varies in length, so it is last. */
async function fingerprint({ username, identity }: { username: string; identity: PublicIdentity }) {
  const input = concatBytes(
    utf8('e2ee-chat/v1/safety-number\0'),
    identity.identityKey,
    identity.signingKey,
    utf8(username),
  );
  const hash: Bytes = new Uint8Array(await crypto.subtle.digest('SHA-512', input));
  return digitGroups(hash, GROUPS_PER_USER);
}

/** Groups of five digits from the start of a hash, for people to compare. */
export function digitGroups(hash: Bytes, count: number): string {
  return Array.from({ length: count }, (_, group) => {
    const bytes = hash.slice(group * BYTES_PER_GROUP, (group + 1) * BYTES_PER_GROUP);
    const value = bytes.reduce((total, byte) => total * 256 + byte, 0);
    return String(value % 100_000).padStart(5, '0');
  }).join('');
}
