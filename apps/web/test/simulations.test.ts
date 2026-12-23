/** The simulations of the lab compute their results, so these tests fail if the crypto code changes. */
import { describe, expect, it } from 'vitest';
import { ATTACKS } from '../src/lab/attacks.ts';
import { TOPICS } from '../src/lab/topics.ts';

const byId = (all: typeof ATTACKS, id: string) => {
  const found = all.find((one) => one.id === id);
  if (!found) throw new Error(`No simulation "${id}"`);
  return found;
};

describe('attacks', () => {
  it.each(ATTACKS.map(({ id }) => id))('%s works only without the protection', async (id) => {
    const { steps, people, scenario, explanation, limits, options } = byId(ATTACKS, id);
    const [weak, strong] = [await steps(false), await steps(true)];
    expect(weak.at(-1)?.outcome?.attack).toBe('succeeded');
    expect(strong.map(({ outcome }) => outcome?.attack)).toContain('blocked');
    expect(people.left.role).toContain('Sender');
    expect(people.middle.role).toContain('Attacker');
    expect(people.right.role).toContain('Receiver');
    expect(options).toBeDefined();
    for (const texts of [scenario, explanation, [limits]]) expect(texts.join('')).not.toBe('');
  });

  it('the attacker reads something only when the attack worked', async () => {
    const views = async (id: string, isProtected: boolean) =>
      (await byId(ATTACKS, id).steps(isProtected)).at(-1)?.middle.map(({ value }) => value) ?? [];
    expect(await views('prekey-exhaustion', false)).toEqual(['“I found a new job”']);
    expect(await views('prekey-exhaustion', true)).toEqual(['Refused']);
    expect(await views('group-membership', false)).toEqual(['“We leave at nine”']);
    expect(await views('group-membership', true)).toEqual(['No copy']);
    // Reads the next message, and one more, before the chat heals.
    expect(await views('device-compromise', true)).toEqual([
      'Refused',
      '“Next: see you at six”',
      '“Then: bring cake”',
      'Refused',
    ]);
    expect(await views('device-compromise', false)).not.toContain('Refused');
  });

  it('flipped bits change exactly the amount, and only without a seal', async () => {
    const read = async (isProtected: boolean) =>
      (await byId(ATTACKS, 'tampering').steps(isProtected)).at(-1)?.right[0]?.value;
    expect(await read(false)).toBe('“Please pay Carol 90 euros”');
    expect(await read(true)).toBe('Refused');
  });

  it('a gap is counted, but not after the newest message', async () => {
    const steps = await byId(ATTACKS, 'suppression').steps(true);
    expect(steps[2]?.right.at(-1)?.value).toBe('1 message');
    expect(steps[3]?.right.at(-1)?.value).toBe('1 message, not 2');
    expect(steps[3]?.outcome?.attack).toBe('succeeded');
  });

  it('both forged group changes are refused', async () => {
    const steps = await byId(ATTACKS, 'group-membership').steps(true);
    expect([steps[1], steps[2]].map((step) => step?.right[0]?.value)).toEqual([
      'Refused',
      'Refused',
    ]);
  });
});

describe('the protocol', () => {
  it.each(TOPICS.map(({ id }) => id))('%s runs to the end', async (id) => {
    const steps = await byId(TOPICS, id).steps(true);
    expect(steps.length).toBeGreaterThan(3);
    for (const { outcome } of steps) expect(outcome).toBeUndefined();
  });

  const values = async (id: string, step: number, place: 'left' | 'right') =>
    (await byId(TOPICS, id).steps(true))[step]?.[place].map(({ value }) => value) ?? [];

  it('shows what really happens', async () => {
    const agreement = await byId(TOPICS, 'key-agreement').steps(true);
    const session = agreement.at(-1)?.left[0]?.value;
    expect(session).toMatch(/^[0-9a-f]{16}$/);
    expect(agreement.at(-1)?.right[0]?.value).toBe(session);
    expect(await values('rotation', 3, 'right')).toEqual(['Opens', 'Does not open']);
    expect(await values('verification', 2, 'left')).toContain('The same');
    expect((await values('group-changes', 4, 'right'))[0]).toBe('alice, bob');
    // One change of direction gives the one who receives new keys. The other side keeps its own.
    const ratchet = await byId(TOPICS, 'ratchet').steps(true);
    const isNew = (step: number, place: 'left' | 'right') =>
      ratchet[step]?.[place][0]?.state === 'new';
    expect([1, 2, 3, 4].map((step) => [isNew(step, 'left'), isNew(step, 'right')])).toEqual([
      [false, true],
      [false, false],
      [true, false],
      [false, true],
    ]);
  });

  it('says clearly that linked devices do not exist', () => {
    expect(TOPICS.filter(({ notice }) => notice !== undefined).map(({ id }) => id)).toEqual([
      'device-linking',
    ]);
    expect(byId(TOPICS, 'device-linking').notice).toContain('AEGIS does not have this');
  });
});
