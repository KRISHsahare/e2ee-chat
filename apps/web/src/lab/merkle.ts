/**
 * Merkle trees and their proofs as in RFC 6962 (Certificate Transparency), section 2.1. The checks
 * follow RFC 9162, sections 2.1.3.2 and 2.1.4.2. Only for the key log of the lab. The chat has none.
 */
import type { Bytes } from '@e2ee-chat/crypto';

/** A leaf and a node start differently, so that nobody can pass one off as the other. */
const LEAF = 0;
const NODE = 1;

/** One hash that was calculated on the way to a root, so that the page can show it. */
export interface Fold {
  left: Bytes;
  right: Bytes;
  result: Bytes;
}

/** The part of the tree over the entries from "from" up to, but not including, "to". */
export interface TreeNode {
  from: number;
  to: number;
  hash: Bytes;
}

async function sha256(...parts: (Bytes | [number])[]): Promise<Bytes> {
  const input = new Uint8Array(parts.flatMap((part) => [...part]));
  return new Uint8Array(await crypto.subtle.digest('SHA-256', input));
}

export const leafHash = (entry: Bytes): Promise<Bytes> => sha256([LEAF], entry);
const nodeHash = (left: Bytes, right: Bytes): Promise<Bytes> => sha256([NODE], left, right);

/** The left side of a tree is always the largest full one that leaves something for the right. */
function splitOf(size: number): number {
  let split = 1;
  while (split * 2 < size) split *= 2;
  return split;
}

/** All parts of the tree over these leaves, the whole first. */
export async function treeNodes(leaves: Bytes[], from = 0): Promise<TreeNode[]> {
  const to = from + leaves.length;
  const [only] = leaves;
  if (!only) return [{ from, to, hash: await sha256() }];
  if (leaves.length === 1) return [{ from, to, hash: only }];
  const split = splitOf(leaves.length);
  const left = await treeNodes(leaves.slice(0, split), from);
  const right = await treeNodes(leaves.slice(split), from + split);
  const hash = await nodeHash(rootOf(left), rootOf(right));
  return [{ from, to, hash }, ...left, ...right];
}

function rootOf([root]: TreeNode[]): Bytes {
  if (!root) throw new Error('A tree always has a root');
  return root.hash;
}

export const treeRoot = async (leaves: Bytes[]): Promise<Bytes> => rootOf(await treeNodes(leaves));

/** The hashes beside the way from an entry to the root, from the bottom up. */
export async function inclusionProof(leaves: Bytes[], index: number): Promise<Bytes[]> {
  if (leaves.length <= 1) return [];
  const split = splitOf(leaves.length);
  const [left, right] = [leaves.slice(0, split), leaves.slice(split)];
  return index < split
    ? [...(await inclusionProof(left, index)), await treeRoot(right)]
    : [...(await inclusionProof(right, index - split)), await treeRoot(left)];
}

/** What someone needs who knows the root of the first entries, to see that they are all still there. */
export async function consistencyProof(
  leaves: Bytes[],
  first: number,
  isKnown = true,
): Promise<Bytes[]> {
  if (first === leaves.length) return isKnown ? [] : [await treeRoot(leaves)];
  const split = splitOf(leaves.length);
  const [left, right] = [leaves.slice(0, split), leaves.slice(split)];
  return first <= split
    ? [...(await consistencyProof(left, first, isKnown)), await treeRoot(right)]
    : [...(await consistencyProof(right, first - split, false)), await treeRoot(left)];
}

const half = (value: number) => Math.floor(value / 2);
const isOdd = (value: number) => value % 2 === 1;

/** The root that this proof leads to. Null if it cannot be a proof for this place. */
export async function rootFromInclusion(
  leaf: Bytes,
  index: number,
  size: number,
  proof: Bytes[],
): Promise<{ root: Bytes; folds: Fold[] } | null> {
  if (!Number.isSafeInteger(index) || index < 0 || index >= size) return null;
  const folds: Fold[] = [];
  let [node, last, root] = [index, size - 1, leaf];
  for (const hash of proof) {
    if (last === 0) return null;
    const isRight = isOdd(node) || node === last;
    const [left, right] = isRight ? [hash, root] : [root, hash];
    root = await nodeHash(left, right);
    folds.push({ left, right, result: root });
    // On the edge of the tree, levels without a neighbour are left out.
    while (isRight && !isOdd(node) && node !== 0) [node, last] = [half(node), half(last)];
    [node, last] = [half(node), half(last)];
  }
  return last === 0 ? { root, folds } : null;
}

/** The two roots that this proof leads to. Both have to be the ones that are known. */
export async function rootsFromConsistency(
  first: number,
  second: number,
  firstRoot: Bytes,
  proof: Bytes[],
): Promise<{ old: Bytes; new: Bytes; folds: Fold[] } | null> {
  if (!Number.isSafeInteger(first) || first < 1 || first > second) return null;
  if (first === second) {
    return proof.length === 0 ? { old: firstRoot, new: firstRoot, folds: [] } : null;
  }
  let [node, last] = [first - 1, second - 1];
  while (isOdd(node)) [node, last] = [half(node), half(last)];
  // A full tree is a part of the larger one, so its root is not sent again.
  const [start, ...rest] = node === 0 ? [firstRoot, ...proof] : proof;
  if (!start || proof.length === 0) return null;
  let [oldRoot, newRoot] = [start, start];
  const folds: Fold[] = [];
  const fold = async (left: Bytes, right: Bytes) => {
    const result = await nodeHash(left, right);
    folds.push({ left, right, result });
    return result;
  };
  for (const hash of rest) {
    if (last === 0) return null;
    if (isOdd(node) || node === last) {
      oldRoot = await fold(hash, oldRoot);
      newRoot = await fold(hash, newRoot);
      while (!isOdd(node) && node !== 0) [node, last] = [half(node), half(last)];
    } else {
      newRoot = await fold(newRoot, hash);
    }
    [node, last] = [half(node), half(last)];
  }
  return last === 0 ? { old: oldRoot, new: newRoot, folds } : null;
}
