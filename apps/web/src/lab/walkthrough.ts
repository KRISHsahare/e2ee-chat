/** Something shown one step at a time, with what each of three people has at that moment. */

export type Place = 'left' | 'middle' | 'right';

export interface Item {
  label: string;
  value: string;
  /** "bad" is something that should not have happened. "gone" was deleted or given away. */
  state?: 'new' | 'gone' | 'bad' | 'good';
}

export interface Step {
  title: string;
  text: string;
  /** What goes over the network in this step. */
  move?: {
    from: Place;
    to: Place;
    label: string;
    /** From screen to camera, so not through the hands of the one in the middle. */
    isDirect?: boolean;
  };
  /** What the sender's card shows is an answer to the message, so it comes after it. */
  isSenderLast?: boolean;
  left: Item[];
  middle: Item[];
  right: Item[];
  outcome?: { attack?: 'blocked' | 'succeeded'; title: string; text: string };
}

export interface Walkthrough {
  /** In the address of the page. */
  id: string;
  title: string;
  /** What this is about, before the first step. */
  scenario: string[];
  /** From left to right. */
  people: Record<Place, { name: string; role: string }>;
  /** Computed with new sample users every time. */
  steps: (isProtected: boolean) => Promise<Step[]>;
  /** Names for the two ways to run it. Without them there is only one. */
  options?: { protected: string; unprotected: string };
  /** How it works, and what it does not solve. */
  explanation: string[];
  limits: string;
  /** Said at the top if AEGIS does not have this. */
  notice?: string;
}

export const item = (label: string, value: string, state?: Item['state']): Item =>
  state ? { label, value, state } : { label, value };

export const oldItem = ({ label, value }: Item): Item => ({ label, value });
