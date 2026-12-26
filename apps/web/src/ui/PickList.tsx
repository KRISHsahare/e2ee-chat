import { type ReactNode, useId, useState } from 'react';
import { groupIdOf } from '../client/key-store.ts';
import { Avatar } from './Avatar.tsx';

export interface Choice {
  /** A username, or the key of a group. */
  key: string;
  name: string;
  /** The name they chose for themselves. */
  hint?: string;
}

/** From here on, the list can be searched. */
const MANY = 8;

interface PickListProps {
  legend: string;
  choices: Choice[];
  picked: string[];
  /** Shown if there is nothing to choose from. */
  empty: ReactNode;
  onPick: (picked: string[]) => void;
}

/** Choose any number of people or chats. */
export function PickList({ legend, choices, picked, empty, onPick }: PickListProps) {
  const [query, setQuery] = useState('');
  const id = useId();
  const wanted = query.trim().toLowerCase();
  const shown = choices.filter(({ name, hint = '' }) =>
    `${name} ${hint}`.toLowerCase().includes(wanted),
  );
  return (
    <fieldset className="pick-list">
      <legend>
        {legend} {picked.length > 0 && <span className="hint">{picked.length} chosen</span>}
      </legend>
      {choices.length > MANY && (
        <>
          <label htmlFor={id} className="visually-hidden">
            Search the list
          </label>
          <input
            id={id}
            type="search"
            value={query}
            placeholder="Search the list"
            autoComplete="off"
            onChange={({ target }) => {
              setQuery(target.value);
            }}
          />
          {shown.length === 0 && <p className="hint">Nobody in the list is called that.</p>}
        </>
      )}
      {choices.length === 0 && <p className="hint">{empty}</p>}
      {shown.map(({ key, name, hint }) => (
        <label key={key}>
          <input
            type="checkbox"
            checked={picked.includes(key)}
            onChange={({ target }) => {
              onPick(target.checked ? [...picked, key] : picked.filter((other) => other !== key));
            }}
          />
          <Avatar name={name} isGroup={groupIdOf(key) !== undefined} />
          <span className="pick-name">
            {name}
            {hint && <span className="hint"> {hint}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
