/** The ten scenarios about key logs. All results are computed, so a wrong proof fails here. */
import { describe, expect, it } from 'vitest';
import { KEY_LOG } from '../src/lab/key-log-scenarios.ts';

const stepsOf = async (id: string) => {
  const found = KEY_LOG.find((one) => one.id === id);
  if (!found) throw new Error(`No scenario "${id}"`);
  return found.steps(true);
};
const checksOf = async (id: string) =>
  (await stepsOf(id)).flatMap(({ log }) => log?.checks?.items ?? []);

/** What the last word of each scenario is. Undefined if nobody attacked. */
const RESULTS = {
  honest: undefined,
  'changed-key': 'blocked',
  'split-view': 'succeeded',
  'compare-roots': 'blocked',
  witness: 'succeeded',
  'inclusion-right': undefined,
  'inclusion-wrong': 'blocked',
  'consistency-right': undefined,
  'consistency-wrong': 'blocked',
  refused: 'blocked',
};

it('there are ten, in this order', () => {
  expect(KEY_LOG.map(({ id }) => id)).toEqual(Object.keys(RESULTS));
});

describe.each(Object.entries(RESULTS))('%s', (id, result) => {
  it('ends as announced, and every step shows the log', async () => {
    const steps = await stepsOf(id);
    expect(steps.length).toBeGreaterThan(2);
    expect(steps.at(-1)?.outcome?.attack).toBe(result);
    for (const { log } of steps) {
      expect(log?.pictures.length).toBeGreaterThan(0);
      for (const { entries, nodes } of log?.pictures ?? []) {
        expect(nodes).toHaveLength(2 * entries.length - 1);
      }
    }
  });

  it('says that it is a simulation, and what it cannot prove', () => {
    const one = KEY_LOG.find((scenario) => scenario.id === id);
    expect(one?.notice).toContain('AEGIS has no key log');
    expect(one?.about?.map(({ question }) => question)).toHaveLength(6);
    expect(one?.limits).not.toBe('');
  });
});

it('the trees are the same every time, although the signing keys are new', async () => {
  const roots = async () =>
    (await stepsOf('split-view')).flatMap(
      ({ log }) => log?.pictures.map(({ nodes }) => nodes[0]?.hash) ?? [],
    );
  const first = await roots();
  expect(await roots()).toEqual(first);
  expect(new Set(first).size).toBe(2);
});

it('each check fails only where it should', async () => {
  const states = async (id: string) => (await checksOf(id)).map(({ state }) => state);
  for (const id of ['honest', 'inclusion-right', 'consistency-right', 'split-view']) {
    expect(await states(id), id).not.toContain('bad');
  }
  // The proofs of a key that was changed in the open are right. Only the key is another one.
  const open = await checksOf('changed-key');
  expect(open.filter(({ state }) => state === 'bad').map(({ label }) => label)).toEqual([
    'Same key as before',
    'Bob knows all his entries',
  ]);
  for (const id of [
    'compare-roots',
    'witness',
    'inclusion-wrong',
    'consistency-wrong',
    'refused',
  ]) {
    expect(await states(id), id).toContain('bad');
  }
});

it('never calls a tree proven honest', () => {
  const words = JSON.stringify(KEY_LOG);
  expect(words).not.toMatch(
    /production-ready|guarantee|cannot lie|proves? that the server is honest/i,
  );
});
