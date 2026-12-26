/** Something shown one step at a time, with what each of three people has at that moment. */
import type { Check } from './key-log.ts';

export type Place = 'left' | 'middle' | 'right';

export interface Item {
  label: string;
  value: string;
  /** "bad" is something that should not have happened. "gone" was deleted or given away. */
  state?: 'new' | 'gone' | 'bad' | 'good';
  /** Appears after this many messages of its step have arrived. Only if that is not clear. */
  after?: number;
}

export interface Person {
  name: string;
  role: string;
}

export interface Move {
  from: Place;
  to: Place;
  label: string;
  /** From screen to camera, so not through the hands of the one in the middle. */
  isDirect?: boolean;
}

/** What a part of a tree has to do with the step. Each has a look and a line in the legend. */
export type Mark = 'path' | 'proof' | 'seen' | 'changed';

/** A log as someone sees it, with the tree over its entries. All hashes in full. */
export interface LogPicture {
  title: string;
  entries: { number: number; user: string; key: string; isChanged: boolean }[];
  nodes: { from: number; to: number; hash: string; mark?: Mark }[];
}

export interface LogView {
  contact: { name: string; key: string };
  pictures: LogPicture[];
  /** What the server tries, if it is not honest. */
  attempt?: string;
  checks?: { who: string; items: Check[] };
  /** For those who want to follow every hash. */
  details: { label: string; value: string }[];
}

export interface Step {
  title: string;
  text: string;
  /** What goes over the network in this step. If there are several, one after the other. */
  move?: Move | Move[];
  /** What the sender's card shows is an answer to the message, so it comes after it. */
  isSenderLast?: boolean;
  left: Item[];
  middle: Item[];
  right: Item[];
  /** Someone all messages pass, such as the server while a thief is in the middle. */
  below?: Item[];
  outcome?: { attack?: 'blocked' | 'succeeded'; title: string; text: string };
  /** Only at the end of an attack: what the attacker got to see, and what not. */
  data?: { visible: string[]; safe: string[] };
  /** Only in the scenarios about key logs. */
  log?: LogView;
}

export interface Walkthrough {
  /** In the address of the page. */
  id: string;
  title: string;
  /** What this is about, before the first step. */
  scenario: string[];
  /** From left to right. */
  people: Record<Place, Person> & { below?: Person };
  /** Only for attacks. What really came of it follows from the steps. */
  attack?: { goal: string; action: string; defense: string };
  /** Computed with new sample users every time. */
  steps: (isProtected: boolean) => Promise<Step[]>;
  /** Names for the two ways to run it. Without them there is only one. */
  options?: { protected: string; unprotected: string };
  /** How it works, and what it does not solve. */
  explanation: string[];
  limits: string;
  /** Said at the top if AEGIS does not have this. */
  notice?: string;
  /** What every step is called then. */
  kind?: 'only a plan' | 'a simulation' | 'switched off in AEGIS';
  /** Said below every scenario of a collection. */
  about?: { question: string; answer: string }[];
}

export const movesOf = ({ move }: Step): Move[] => (move ? [move].flat() : []);

export const item = (label: string, value: string, state?: Item['state']): Item =>
  state ? { label, value, state } : { label, value };

/** The text says what happened, so it must have happened. */
export function must(isTrue: boolean): asserts isTrue {
  if (!isTrue) throw new Error('The simulation did not go as described');
}

export const oldItem = ({ label, value }: Item): Item => ({ label, value });
