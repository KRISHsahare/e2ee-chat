import { useRef } from 'react';
import { PALETTE_KEYS } from './CommandPalette.tsx';
import { useShown } from './MessageActions.tsx';

const SHORTCUTS: [keys: string[], text: string][] = [
  [[PALETTE_KEYS], 'Go to any chat, page or action'],
  [['Enter'], 'Send the message'],
  [['Shift', 'Enter'], 'Start a new line'],
  [['Escape'], 'Stop replying or editing, or close a window'],
  [['←', '→'], 'Show the picture before or after an open one'],
];

/** What the keyboard can do. Opened from the palette. */
export function Shortcuts({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useShown(dialog);
  return (
    <dialog ref={dialog} aria-labelledby="shortcuts-title" onClose={onClose}>
      <h2 id="shortcuts-title">Keyboard shortcuts</h2>
      <dl className="shortcuts">
        {SHORTCUTS.map(([keys, text]) => (
          <div key={text}>
            <dt>
              {keys.map((key) => (
                <kbd key={key}>{key}</kbd>
              ))}
            </dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      <div className="dialog-actions">
        <button type="button" className="button is-quiet" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </div>
    </dialog>
  );
}
