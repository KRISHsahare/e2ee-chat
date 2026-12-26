/** The simulations of the lab compute their results, so these tests fail if the crypto code changes. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ATTACKS } from '../src/lab/attacks.ts';
import { KEY_LOG } from '../src/lab/key-log-scenarios.ts';
import { TOPICS } from '../src/lab/topics.ts';
import { type Step, movesOf } from '../src/lab/walkthrough.ts';
import { DEFAULT_CONFIG } from '../../server/src/config.ts';
import { KEEP_KEYS_MS, MAX_PREKEY_AGE_MS, RENEW_PREKEY_MS } from '../src/client/lifecycle.ts';

const byId = (all: typeof ATTACKS, id: string) => {
  const found = all.find((one) => one.id === id);
  if (!found) throw new Error(`No simulation "${id}"`);
  return found;
};

describe('attacks', () => {
  it.each(ATTACKS.map(({ id }) => id))('%s works only without the protection', async (id) => {
    const { steps, people, scenario, explanation, limits, options, attack } = byId(ATTACKS, id);
    const [weak, strong] = [await steps(false), await steps(true)];
    expect(weak.at(-1)?.outcome?.attack).toBe('succeeded');
    expect(strong.map(({ outcome }) => outcome?.attack)).toContain('blocked');
    expect(people.left.role).toContain('Sender');
    expect(people.middle.role).toContain('Attacker');
    expect(people.right.role).toContain('Receiver');
    expect(options).toBeDefined();
    expect(Object.values(attack ?? {}).filter((text) => text.length > 20)).toHaveLength(3);
    for (const run of [weak, strong]) {
      expect(run.at(-1)?.data?.visible.length).toBeGreaterThan(0);
      expect(run.at(-1)?.data?.safe.length).toBeGreaterThan(0);
      expect(run.slice(0, -1).some(({ data }) => data)).toBe(false);
    }
    for (const texts of [scenario, explanation, [limits]]) expect(texts.join('')).not.toBe('');
  });

  it('the attacker reads something only when the attack worked', async () => {
    const views = async (id: string, isProtected: boolean) =>
      (await byId(ATTACKS, id).steps(isProtected)).at(-1)?.middle.map(({ value }) => value) ?? [];
    expect(await views('prekey-exhaustion', false)).toEqual(['“I found a new job”']);
    expect(await views('prekey-exhaustion', true)).toEqual(['Refused']);
    expect(await views('group-membership', false)).toEqual(['“We leave at nine”']);
    expect(await views('group-membership', true)).toEqual(['No copy']);
    expect(await views('device-compromise', false)).not.toContain('Refused');
  });

  it('a theft opens nothing old, then two messages, and heals, until the thief comes back', async () => {
    const steps = await byId(ATTACKS, 'device-compromise').steps(true);
    const shown = (step: number, place: 'left' | 'middle' | 'right') =>
      steps[step]?.[place].map(({ value }) => value);
    const labels = (step: number) => movesOf(steps[step] as Step).map(({ label }) => label);
    // Two messages in one step, and both keys are gone before the thief comes.
    expect(labels(0)).toHaveLength(2);
    expect(shown(0, 'right')).toEqual(['“Old: my address”', '“Old: my number”', 'Deleted']);
    expect(shown(1, 'middle')).toEqual(['Refused']);
    expect(shown(4, 'middle')).toEqual([
      'Refused',
      '“Next: see you at six”',
      '“Then: bring cake”',
      'Refused',
    ]);
    expect(steps.map(({ outcome }) => outcome?.attack)).toEqual([
      undefined,
      'blocked',
      'succeeded',
      undefined,
      'blocked',
      'succeeded',
      undefined,
    ]);
    // Bob's answers are messages of their own, and Alice reads them.
    expect(labels(3)).toEqual(['Answer, stolen key', 'Encrypted message']);
    expect(labels(4)).toEqual(['Answer, new key', 'Encrypted message']);
    expect(shown(3, 'left')?.[0]).toBe('“Good idea”');
    // A thief who copies again and again is not locked out by any number of answers.
    expect(shown(5, 'middle')).toEqual(['“Later: the new door code”', '“Later: my holiday”']);

    // Before each new copy, Bob really answered twice, so the copy before was worthless.
    expect(steps[4]?.below?.[0]?.value).toBe('7 messages');
    expect(steps[5]?.below?.[0]?.value).toBe('17 messages');

    const weak = await byId(ATTACKS, 'device-compromise').steps(false);
    expect(weak[0]?.right.at(-1)?.value).toBe('Kept');
    expect(weak[1]?.outcome?.attack).toBe('succeeded');
  });

  it('a theft is shown from four sides, and the server learns no text', async () => {
    const { steps, people } = byId(ATTACKS, 'device-compromise');
    expect(people.below?.name).toBe('Server');
    for (const isProtected of [true, false]) {
      const all = await steps(isProtected);
      const server = all.map(({ below }) => below?.map(({ value }) => value).join(' ') ?? '');
      for (const text of server) expect(text).not.toBe('');
      expect(server[0]).toMatch(/2 messages/);
      expect(server.join(' ')).not.toMatch(/address|six|cake|secret|door|holiday/);
    }
  });

  /** Everything in quotation marks is the text of a message. */
  const textsIn = (all: string[]) => new Set(all.join(' ').match(/“[^”]+”/g) ?? []);

  it.each(ATTACKS.map(({ id }) => id))(
    '%s: the summary says what the attacker read',
    async (id) => {
      for (const isProtected of [true, false]) {
        const steps = await byId(ATTACKS, id).steps(isProtected);
        const read = textsIn(steps.flatMap(({ middle }) => middle.map(({ value }) => value)));
        const { visible = [], safe = [] } = steps.at(-1)?.data ?? {};
        expect(textsIn(visible)).toEqual(read);
        for (const text of textsIn(safe)) expect([...read]).not.toContain(text);
      }
    },
  );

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
    // Only these two have an attacker.
    const isAttacked = ['forward-secrecy', 'device-removal'].includes(id);
    expect(steps.some(({ outcome }) => outcome)).toBe(isAttacked);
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
      'device-removal',
    ]);
    for (const id of ['device-linking', 'device-removal'])
      expect(byId(TOPICS, id).notice).toContain('AEGIS does not have this switched on');
  });

  it('forward secrecy: old keys are gone, one waits for a late message, and a thief can stay', async () => {
    const steps = await byId(TOPICS, 'forward-secrecy').steps(true);
    const at = (step: number, place: 'left' | 'middle' | 'right', label: string) =>
      steps[step]?.[place].find((one) => one.label === label)?.value;
    // Every message has another key, and both sides know the same ones.
    const keys = [1, 2, 3].map((n) => at(1, 'left', `Key ${String(n)}`));
    expect(new Set(keys).size).toBe(3);
    for (const key of keys) expect(key).toMatch(/^[0-9a-f]{8}$/);
    expect(at(1, 'right', 'Keys 1 to 3')).toBe('Deleted');
    // An answer turns the other ratchet.
    expect(steps[2]?.left.find(({ label }) => label === 'Root key')?.state).toBe('new');
    expect(at(2, 'left', 'Root key')).not.toBe(at(0, 'left', 'Root key'));
    expect(at(3, 'right', 'Key kept')).toBe('1, for message 4');
    expect([1, 2, 3].map((n) => at(4, 'middle', `Message ${String(n)}`))).toEqual([
      'Refused',
      'Refused',
      'Refused',
    ]);
    expect(at(5, 'middle', 'Message 4')).toBe('“The key is under the mat”');
    expect(at(6, 'middle', 'After a new copy')).toMatch(/^“/);
    expect(at(6, 'middle', 'With the old copy')).toBe('Refused');
    expect(steps.map(({ outcome }) => outcome?.attack)).toEqual([
      ...Array<undefined>(4).fill(undefined),
      'blocked',
      'succeeded',
      'succeeded',
    ]);
  });

  it('a removed device gets no copy, and cannot come back, but keeps what it has', async () => {
    const steps = await byId(TOPICS, 'device-removal').steps(true);
    const at = (step: number, place: 'left' | 'middle' | 'right') =>
      steps[step]?.[place].map(({ value }) => value);
    expect(movesOf(steps[1] as Step)).toHaveLength(2);
    expect(at(1, 'middle')).toEqual(['“The code is 4071”']);
    expect(at(3, 'left')).toContain('Phone');
    expect(movesOf(steps[4] as Step)).toHaveLength(1);
    expect(at(4, 'middle')).toEqual(['No copy']);
    expect(at(4, 'right')).toContain('“The code is new”');
    expect(at(5, 'left')?.filter((value) => value === 'Refused')).toHaveLength(2);
    expect(steps.at(-1)?.outcome?.attack).toBe('succeeded');
  });

  it('names the numbers that the app and the server really use', () => {
    const day = 24 * 60 * 60_000;
    expect(DEFAULT_CONFIG.rateLimits.oneTimePrekey).toEqual({ max: 10, windowMs: 60 * 60_000 });
    expect([RENEW_PREKEY_MS, KEEP_KEYS_MS, MAX_PREKEY_AGE_MS]).toEqual(
      [7, 30, 45].map((n) => n * day),
    );
    const texts = [...ATTACKS, ...TOPICS].flatMap(({ explanation }) => explanation).join(' ');
    expect(texts).toContain('at most 10 one-time keys');
    expect(texts).toContain('older than 45 days');
  });
});

describe('every simulation of the lab', () => {
  const ALL = [...ATTACKS, ...TOPICS, ...KEY_LOG];
  /** What a run ends with. Fingerprints and signatures are new in every run. */
  const results = (steps: Step[]) =>
    steps.map(({ title, outcome, left, middle, right }) => [
      title,
      outcome,
      ...[left, middle, right].map((items) => items.map(({ label, state }) => [label, state])),
    ]);
  afterEach(() => vi.unstubAllGlobals());

  it.each(ALL.map(({ id }) => id))('%s ends the same again, also several at once', async (id) => {
    const { steps, options } = byId(ALL, id);
    for (const isProtected of options ? [true, false] : [true]) {
      const first = results(await steps(isProtected));
      const others = await Promise.all([steps(isProtected), steps(isProtected)]);
      for (const other of others) expect(results(other)).toEqual(first);
    }
  });

  it('works without a network and without storage', async () => {
    const forbidden = vi.fn(() => {
      throw new Error('The lab must not do this');
    });
    for (const name of ['fetch', 'WebSocket', 'XMLHttpRequest', 'EventSource'])
      vi.stubGlobal(name, forbidden);
    for (const name of ['indexedDB', 'localStorage', 'sessionStorage'])
      vi.stubGlobal(name, new Proxy({}, { get: forbidden }));
    for (const { steps } of ALL) await Promise.all([steps(true), steps(false)]);
    expect(forbidden).not.toHaveBeenCalled();
  });

  it('makes new keys in every run', async () => {
    const root = async () => (await byId(ALL, 'ratchet').steps(true))[0]?.left[0]?.value;
    expect(await root()).not.toBe(await root());
  });
});
