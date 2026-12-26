/** The simulated key log of the lab. Its trees and proofs follow RFC 6962 (and RFC 9162). */
import { createHash } from 'node:crypto';
import type { Bytes } from '@e2ee-chat/crypto';
import { describe, expect, it } from 'vitest';
import { fromHex, toHex } from '../src/client/encoding.ts';
import {
  type Answer,
  KeyLog,
  Witness,
  checkAnswer,
  compareHeads,
  isSigned,
  newSigner,
  sampleKey,
} from '../src/lab/key-log.ts';
import {
  consistencyProof,
  inclusionProof,
  leafHash,
  rootFromInclusion,
  rootsFromConsistency,
  treeNodes,
  treeRoot,
} from '../src/lab/merkle.ts';

/** The published entries and roots that implementations of Certificate Transparency test with. */
const ENTRIES = [
  '',
  '00',
  '10',
  '2021',
  '3031',
  '40414243',
  '5051525354555657',
  '606162636465666768696a6b6c6d6e6f',
];
const ROOTS = [
  '6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d',
  'fac54203e7cc696cf0dfcb42c92a1d9dbaf70ad9e621f4bd8d98662f00e3c125',
  'aeb6bcfe274b70a14fb067a5e5578264db0fa9b51af5e0ba159158f329e06e77',
  'd37ee418976dd95753c1c73862b9398fa2a2cf9b4ff0fdfe8b30cd95209614b7',
  '4e3bbb1f7b478dcfe71fb631631519a3bca12c9aefca1612bfce4c13a86264d4',
  '76e67dadbcdf1e10e1b74ddc608abd2f98dfb16fbce75277b5232a127f2087ef',
  'ddb89be403809e325750d3d263cd78929c2942b7942a34b77e122c9594a74c8c',
  '5dc9da79a70659a9ad559cb701ded9a2ab9d823aad2f4960cfe370eff4604328',
];
const leaves = await Promise.all(ENTRIES.map((entry) => leafHash(fromHex(entry))));
const flip = (bytes: Bytes): Bytes => bytes.map((byte, index) => (index === 0 ? byte ^ 1 : byte));
const sizes = Array.from({ length: 8 }, (_, index) => index + 1);

describe('the tree', () => {
  it('has the published roots', async () => {
    const roots = await Promise.all(sizes.map((size) => treeRoot(leaves.slice(0, size))));
    expect(roots.map(toHex)).toEqual(ROOTS);
    expect(toHex(await treeRoot([]))).toBe(createHash('sha256').digest('hex'));
  });

  it('gives the published proofs', async () => {
    expect((await inclusionProof(leaves, 0)).map(toHex)).toEqual([
      '96a296d224f285c67bee93c30f8a309157f0daa35dc5b87e410b78630a09cfc7',
      '5f083f0a1a33ca076a95279832580db3e0ef4584bdff1f54c8a360f50de3031e',
      '6b47aaf29ee3c2af9af889bc1fb9254dabd31177f16232dd6aab035ca39bf6e4',
    ]);
    expect((await consistencyProof(leaves, 6)).map(toHex)).toEqual([
      '0ebc5d3437fbe2db158b9f126a1d118e308181031d0a949f8dededebc558ef6a',
      'ca854ea128ed050b41b35ffc1b87b8eb2bde461e9e3b5596ece6b9d5975a0ae0',
      'd37ee418976dd95753c1c73862b9398fa2a2cf9b4ff0fdfe8b30cd95209614b7',
    ]);
  });

  it('lists every node once, with the root first', async () => {
    const nodes = await treeNodes(leaves.slice(0, 6));
    expect(nodes).toHaveLength(11);
    expect(nodes[0]).toMatchObject({ from: 0, to: 6 });
  });
});

describe('inclusion proofs', () => {
  it('lead to the root for every entry of every size, and only there', async () => {
    for (const size of sizes) {
      const tree = leaves.slice(0, size);
      for (const [index, leaf] of tree.entries()) {
        const proof = await inclusionProof(tree, index);
        const rootOf = async (...input: Parameters<typeof rootFromInclusion>) => {
          const result = await rootFromInclusion(...input);
          return result && toHex(result.root);
        };
        const root = ROOTS[size - 1];
        expect(await rootOf(leaf, index, size, proof)).toBe(root);
        expect(await rootOf(flip(leaf), index, size, proof)).not.toBe(root);
        for (const at of proof.keys()) {
          const changed = proof.map((hash, other) => (other === at ? flip(hash) : hash));
          expect(await rootOf(leaf, index, size, changed)).not.toBe(root);
        }
        // Too long, too short, and for an entry that is not there.
        expect(await rootOf(leaf, index, size, [...proof, leaf])).toBeNull();
        if (proof.length > 0) expect(await rootOf(leaf, index, size, proof.slice(1))).toBeNull();
        expect(await rootOf(leaf, size, size, proof)).toBeNull();
        expect(await rootOf(leaf, -1, size, proof)).toBeNull();
        if (size > 1) {
          expect(await rootOf(leaf, (index + 1) % size, size, proof)).not.toBe(root);
        }
      }
    }
  });
});

describe('consistency proofs', () => {
  it('lead from every smaller tree to every larger one, and only there', async () => {
    for (const second of sizes) {
      const tree = leaves.slice(0, second);
      for (let first = 1; first <= second; first++) {
        const old = await treeRoot(leaves.slice(0, first));
        const proof = await consistencyProof(tree, first);
        const isProven = async (from: Bytes, hashes: Bytes[], size = first) => {
          const roots = await rootsFromConsistency(size, second, from, hashes);
          return (
            roots !== null &&
            toHex(roots.old) === toHex(from) &&
            toHex(roots.new) === ROOTS[second - 1]
          );
        };
        expect(await isProven(old, proof), `${String(first)} to ${String(second)}`).toBe(true);
        expect(await isProven(flip(old), proof)).toBe(false);
        for (const at of proof.keys()) {
          const changed = proof.map((hash, other) => (other === at ? flip(hash) : hash));
          expect(await isProven(old, changed)).toBe(false);
          expect(await isProven(old, proof.toSpliced(at, 1))).toBe(false);
        }
        expect(await isProven(old, [...proof, old])).toBe(false);
        expect(await isProven(old, proof, second + 1)).toBe(false);
        expect(await isProven(old, proof, 0)).toBe(false);
      }
    }
  });
});

describe('a client', () => {
  /** What an honest server answers when someone asks for Bob, after they saw 4 entries. */
  async function honest() {
    const signer = await newSigner();
    const log = await KeyLog.start(signer);
    const seen = await log.head();
    await log.publish('erin', await sampleKey('erin'));
    await log.publish('frank', await sampleKey('frank'));
    const answer = await log.answer(1, 4);
    const states = async (changes: Partial<Answer>, before: typeof seen | null = seen) =>
      (await checkAnswer(signer.publicKey, 'bob', before, { ...answer, ...changes })).map(
        ({ state }) => state,
      );
    return { signer, log, seen, answer, states };
  }

  it('accepts an honest answer, and says what it could not check on a first visit', async () => {
    const { states } = await honest();
    expect(await states({})).toEqual(['good', 'good', 'good']);
    expect(await states({}, null)).toEqual(['good', 'good', 'open']);
  });

  it('refuses another key, a false signature, and proofs that are missing', async () => {
    const { answer, states } = await honest();
    const key = await sampleKey('attacker');
    expect(await states({ entry: { ...answer.entry, key } })).toEqual(['good', 'bad', 'good']);
    expect(await states({ entry: { ...answer.entry, user: 'carol' } })).toContain('bad');
    expect(await states({ inclusion: null })).toEqual(['good', 'bad', 'good']);
    expect(await states({ consistency: null })).toEqual(['good', 'good', 'bad']);
    const other = await newSigner();
    const forged = await (await KeyLog.start(other)).head();
    expect((await states({ head: forged }))[0]).toBe('bad');
    // The size is signed as well.
    expect((await states({ head: { ...answer.head, size: 7 } }))[0]).toBe('bad');
  });

  it('refuses the genuine entry of someone else', async () => {
    const { log, states } = await honest();
    expect(await states(await log.answer(2, 4))).toEqual(['good', 'bad', 'good']);
  });

  it('refuses a tree that became shorter, or another one of the same size', async () => {
    const { signer, log } = await honest();
    const seen = await log.head();
    const short = await log.answer(1, 4, 4);
    expect((await checkAnswer(signer.publicKey, 'bob', seen, short))[2]).toMatchObject({
      state: 'bad',
      text: 'The log became shorter. Entries are missing.',
    });
    const fork = log.fork();
    await fork.replace(1, await sampleKey('attacker'));
    const other = await fork.answer(1, 6);
    expect((await checkAnswer(signer.publicKey, 'bob', seen, other))[2]?.state).toBe('bad');
  });

  it('refuses a changed past also if the old tree was not full', async () => {
    // With 3 entries the proof does lead to the new root. Only the old one does not fit.
    const { signer, log } = await honest();
    const seen = await log.head(3);
    expect(
      (await checkAnswer(signer.publicKey, 'bob', seen, await log.answer(1, 3)))[2]?.state,
    ).toBe('good');
    await log.replace(0, await sampleKey('attacker'));
    const checks = await checkAnswer(signer.publicKey, 'bob', seen, await log.answer(1, 3));
    expect(checks.map(({ state }) => state)).toEqual(['good', 'good', 'bad']);
  });

  it('sees a split view only by comparing', async () => {
    const { signer, log, seen } = await honest();
    const fork = log.fork();
    await fork.replace(5, await sampleKey('attacker'));
    // The change is after what was seen, so every proof of the fork is right.
    const states = (
      await checkAnswer(signer.publicKey, 'frank', seen, await fork.answer(5, 4))
    ).map(({ state }) => state);
    expect(states).toEqual(['good', 'good', 'good']);
    const [ours, theirs] = [await fork.head(), await log.head()];
    expect(await isSigned(signer.publicKey, ours)).toBe(true);
    expect(compareHeads(ours, theirs)).toBe('split');
    expect(compareHeads(ours, ours)).toBe('same');
    // Different sizes say nothing without a proof.
    expect(compareHeads(ours, seen)).toBe('unclear');
  });
});

describe('a witness', () => {
  it('confirms a growing log, and never two histories. One that lies confirms both', async () => {
    const signer = await newSigner();
    const log = await KeyLog.start(signer);
    const fork = log.fork();
    await fork.replace(1, await sampleKey('attacker'));
    const [honest, colluding] = [
      await Witness.start(signer.publicKey),
      await Witness.start(signer.publicKey, true),
    ];
    expect(await honest.confirm(await log.head(), null)).not.toBeNull();
    expect(await honest.confirm(await fork.head(), [])).toBeNull();
    await log.publish('erin', await sampleKey('erin'));
    expect(await honest.confirm(await log.head(), null)).toBeNull();
    const signature = await honest.confirm(await log.head(), await log.consistency(4));
    expect(await honest.hasConfirmed(await log.head(), signature)).toBe(true);
    expect(await honest.hasConfirmed(await fork.head(), signature)).toBe(false);
    for (const one of [log, fork]) {
      const head = await one.head();
      expect(await colluding.hasConfirmed(head, await colluding.confirm(head, null))).toBe(true);
    }
  });
});
