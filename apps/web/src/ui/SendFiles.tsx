import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import type { NewFile } from '../client/chat-client.ts';
import { fromBase64 } from '../client/encoding.ts';
import { UnusableFileError, prepareFile } from '../media/prepare.ts';
import { BlobImage } from './BlobMedia.tsx';
import { Icon } from './Icon.tsx';
import { useShown } from './MessageActions.tsx';
import { KIND_NAMES, countOf, describeSize } from './texts.ts';

export const MAX_FILES = 10;

interface SendFilesProps {
  files: File[];
  /** What was already written becomes the text of the first file. */
  text: string;
  onSend: (files: NewFile[], text: string) => void;
  /** When it has left. */
  onClose: () => void;
}

type Item = { name: string } & (
  { state: 'waiting' } | { state: 'ready'; file: NewFile } | { state: 'unusable'; reason: string }
);

/** Shows what is about to be sent. Files are read and made smaller here, before anything leaves. */
export function SendFiles({ files, text: before, onSend, onClose }: SendFilesProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<Item[]>(() =>
    files.map(({ name }) => ({ name, state: 'waiting' })),
  );
  const [text, setText] = useState(before);
  useShown(dialog);

  useEffect(() => {
    let isGone = false;
    const prepare = async () => {
      // One after the other, because large photos need a lot of memory.
      for (const [index, file] of files.entries()) {
        const { name } = file;
        const item = await prepareFile(file).then(
          (ready): Item => ({ name, state: 'ready', file: ready }),
          (error: unknown): Item => {
            const isKnown = error instanceof UnusableFileError;
            if (!isKnown) console.error(error);
            const reason = isKnown
              ? error.message
              : 'This file could not be read. Choose it again.';
            return { name, state: 'unusable', reason };
          },
        );
        if (isGone) return;
        setItems((all) => all.map((old, at) => (at === index ? item : old)));
      }
    };
    void prepare();
    return () => {
      isGone = true;
    };
  }, [files]);

  const ready = items.flatMap((item) => (item.state === 'ready' ? [item.file] : []));
  const isWaiting = items.some(({ state }) => state === 'waiting');
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (isWaiting || ready.length === 0) return;
    onSend(ready, text);
    dialog.current?.close();
  };

  return (
    <dialog
      ref={dialog}
      className="send-files"
      aria-labelledby="files-title"
      onClose={({ currentTarget }) => {
        const leaving = currentTarget.getAnimations().map(({ finished }) => finished);
        void Promise.allSettled(leaving).then(onClose);
      }}
    >
      <h2 id="files-title">Send {countOf(files.length, 'file')}</h2>
      <form className="form" onSubmit={submit}>
        <ul className="chosen-files" aria-busy={isWaiting}>
          {items.map((item, index) => (
            <li key={index}>
              <Thumbnail item={item} />
              <p>
                <strong>{item.name}</strong>
                <span className={item.state === 'unusable' ? 'error' : 'hint'}>
                  {describe(item)}
                </span>
              </p>
            </li>
          ))}
        </ul>
        <label htmlFor="files-text">
          {files.length === 1 ? 'Message (optional)' : 'Message with the first file (optional)'}
        </label>
        <input
          id="files-text"
          value={text}
          autoComplete="off"
          dir="auto"
          onChange={({ target }) => {
            setText(target.value);
          }}
        />
        <p className="hint">Encrypted in this browser before anything is uploaded.</p>
        <div className="dialog-actions">
          <button type="button" className="button is-quiet" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="button" disabled={isWaiting || ready.length === 0}>
            {isWaiting ? 'Preparing' : `Send ${countOf(ready.length, 'file')}`}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function Thumbnail({ item }: { item: Item }) {
  const preview = item.state === 'ready' ? item.file.preview : undefined;
  return (
    <span className="thumbnail">
      {preview === undefined ? <Icon name="file" /> : <Picture preview={preview} />}
    </span>
  );
}

function Picture({ preview }: { preview: string }) {
  const [content] = useState(() => fromBase64(preview));
  return <BlobImage content={content} type="image/jpeg" alt="" />;
}

function describe(item: Item): string {
  if (item.state === 'waiting') return 'Preparing';
  if (item.state === 'unusable') return item.reason;
  const { kind, content, name } = item.file;
  const what = `${KIND_NAMES[kind]}, ${describeSize(content.length)}.`;
  const isRedrawn = kind === 'image' && !/\.gif$/i.test(name);
  return isRedrawn
    ? `${what} The location and other hidden details are removed.`
    : `${what} Sent unchanged. It may show where, when or by whom it was made.`;
}
