import { Avatar } from './Avatar.tsx';

export interface Choice {
  /** A username, or the key of a group. */
  key: string;
  name: string;
  /** The name they chose for themselves. */
  hint?: string;
}

interface PickListProps {
  legend: string;
  choices: Choice[];
  picked: string[];
  /** Shown if there is nothing to choose from. */
  empty: string;
  onPick: (picked: string[]) => void;
}

/** Choose any number of people or chats. */
export function PickList({ legend, choices, picked, empty, onPick }: PickListProps) {
  return (
    <fieldset className="pick-list">
      <legend>{legend}</legend>
      {choices.length === 0 && <p className="hint">{empty}</p>}
      {choices.map(({ key, name, hint }) => (
        <label key={key}>
          <input
            type="checkbox"
            checked={picked.includes(key)}
            onChange={({ target }) => {
              onPick(target.checked ? [...picked, key] : picked.filter((other) => other !== key));
            }}
          />
          <Avatar name={name} />
          <span className="pick-name">
            {name}
            {hint && <span className="hint"> {hint}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
