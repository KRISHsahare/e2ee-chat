import { beforeAll, expect, it } from 'vitest';
import type { PublicIdentity } from './handshake.ts';
import { safetyNumber } from './safety-number.ts';
import { createUser } from './test-helpers.ts';

type User = { username: string; identity: PublicIdentity };
let alice: User;
let bob: User;
let mallory: PublicIdentity;

beforeAll(async () => {
  const [a, b, m] = await Promise.all([createUser(), createUser(), createUser()]);
  alice = { username: 'alice', identity: a.own.identity };
  bob = { username: 'bob', identity: b.own.identity };
  mallory = m.own.identity;
});

it('is the same 60 digits for both users', async () => {
  const number = await safetyNumber(alice, bob);
  expect(number).toMatch(/^\d{60}$/);
  expect(await safetyNumber(bob, alice)).toBe(number);
});

it('changes with any key or username, on either side', async () => {
  const numbers = [await safetyNumber(alice, bob)];
  for (const key of ['identityKey', 'signingKey'] as const) {
    const swap = (user: User) => ({
      ...user,
      identity: { ...user.identity, [key]: mallory[key] },
    });
    numbers.push(await safetyNumber(swap(alice), bob), await safetyNumber(alice, swap(bob)));
  }
  numbers.push(await safetyNumber({ ...alice, username: 'alicf' }, bob));
  numbers.push(await safetyNumber(alice, { ...bob, username: 'bobb' }));
  expect(new Set(numbers).size).toBe(7);
});

it('differs between two victims of a man in the middle', async () => {
  // Mallory gives each of them her own key in place of the other's.
  const onAliceScreen = await safetyNumber(alice, { ...bob, identity: mallory });
  const onBobScreen = await safetyNumber({ ...alice, identity: mallory }, bob);
  expect(onAliceScreen).not.toBe(onBobScreen);
});

it('keeps giving the same number for the same keys', async () => {
  // Calculated separately, in Python. A changed calculation would make every verified number look wrong after an update.
  const key = (value: number) => new Uint8Array(65).fill(value);
  const number = await safetyNumber(
    { username: 'alice', identity: { identityKey: key(1), signingKey: key(2) } },
    { username: 'bob', identity: { identityKey: key(3), signingKey: key(4) } },
  );
  expect(number).toBe('437765154926164756958433778719931590126464910121749077134538');
});
