import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { Icon, type IconName } from './Icon.tsx';

export interface Command {
  /** Never the same for two commands. */
  key: string;
  name: string;
  /** What kind of thing it is, or another name for it. Also searched. */
  hint: string;
  icon: IconName;
  run: () => void;
}

const isMac = /Mac|iP/.test(navigator.platform);
export const PALETTE_KEYS = isMac ? '⌘ K' : 'Ctrl K';

export const isPaletteKey = (event: globalThis.KeyboardEvent): boolean =>
  event.key.toLowerCase() === 'k' &&
  (isMac ? event.metaKey : event.ctrlKey) &&
  !event.shiftKey &&
  !event.altKey;

/** Finds chats, pages and actions by name. Everything in it also has a place in the interface. */
export function CommandPalette({
  commands,
  onClose,
}: {
  commands: Command[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const words = query.toLowerCase().split(/\s+/);
  const found = commands.filter(({ name, hint }) => {
    const text = `${name} ${hint}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const chosen = Math.min(index, found.length - 1);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  useEffect(() => {
    list.current?.children[chosen]?.scrollIntoView({ block: 'nearest' });
  }, [chosen]);

  const run = (command: Command | undefined) => {
    if (!command) return;
    dialog.current?.close(); // First, so that the focus goes back before the command moves it.
    command.run();
  };
  const press = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined && found.length > 0) {
      event.preventDefault();
      setIndex((chosen + step + found.length) % found.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(found[chosen]);
    }
  };

  return (
    <dialog ref={dialog} className="palette" aria-label="Go to" onClose={onClose}>
      <div className="palette-top">
        <Icon name="search" />
        <input
          type="text"
          role="combobox"
          aria-label="Search chats, pages and actions"
          aria-expanded
          aria-controls={id}
          aria-activedescendant={found.length > 0 ? `${id}-${String(chosen)}` : undefined}
          aria-autocomplete="list"
          placeholder="Chat, page or action"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          value={query}
          onChange={({ target }) => {
            setQuery(target.value);
            setIndex(0);
          }}
          onKeyDown={press}
        />
        <button type="button" className="icon-button" onClick={() => dialog.current?.close()}>
          <Icon name="close" />
          <span className="visually-hidden">Close</span>
        </button>
      </div>
      <ul ref={list} id={id} role="listbox" aria-label="Results">
        {found.map((command, place) => (
          <li
            key={command.key}
            id={`${id}-${String(place)}`}
            role="option"
            aria-selected={place === chosen}
            onClick={() => {
              run(command);
            }}
          >
            <Icon name={command.icon} />
            <span className="palette-name">{command.name}</span>
            <span className="hint">{command.hint}</span>
          </li>
        ))}
      </ul>
      <p className="hint palette-empty" role="status">
        {found.length === 0 &&
          'Nothing here has that name. To write to someone new, search for “new chat”.'}
      </p>
    </dialog>
  );
}
