import type { Bytes } from '@e2ee-chat/crypto';
import { useMemo, useRef, useState } from 'react';
import type { FileReference } from '../client/content.ts';
import { fromBase64 } from '../client/encoding.ts';
import { FileError } from '../client/errors.ts';
import { detectType, typeToShow } from '../media/detect.ts';
import { BlobImage, BlobVideo, saveFile } from './BlobMedia.tsx';
import { Icon } from './Icon.tsx';
import { useShown } from './MessageActions.tsx';
import { Player } from './Player.tsx';
import { formatDuration } from './format.ts';
import { useGrowth } from './motion.ts';
import { KIND_NAMES, describeSize } from './texts.ts';

export type OpenFile = (seq: number) => Promise<Bytes>;

interface AttachmentProps {
  seq: number;
  file: FileReference;
  /** Who sent it, or "You". */
  author: string;
  /** Hides pictures until someone asks for them. For people who are not contacts. */
  hidesPreview: boolean;
  onOpen: OpenFile;
}

/** The file of a message. It is only fetched and decrypted when someone wants to see it. */
export function Attachment({ seq, file, author, hidesPreview, onOpen }: AttachmentProps) {
  const [problem, setProblem] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [shown, setShown] = useState<{ content: Bytes; type: string }>();

  const load = async (): Promise<Bytes | undefined> => {
    if (isLoading) return undefined;
    setProblem(null);
    setIsLoading(true);
    try {
      return await onOpen(seq);
    } catch (error) {
      if (!(error instanceof FileError)) console.error(error);
      setProblem(explain(error, author));
      return undefined;
    } finally {
      setIsLoading(false);
    }
  };
  /** Undefined if it is not what it claims to be. Then it can only be saved. */
  const loadToShow = async () => {
    const content = await load();
    if (!content) return undefined;
    const type = typeToShow(content, file.kind);
    if (type) return { content, type };
    setProblem('This is not the kind of file that it claims to be, so it is not shown.');
    return undefined;
  };
  const save = async () => {
    const content = shown?.content ?? (await load());
    if (content) saveFile(content, file.name);
  };

  const { kind, name } = file;
  const isPicture = kind === 'image' || kind === 'video';
  return (
    <div className="attachment" aria-busy={isLoading}>
      {isPicture ? (
        <button
          type="button"
          className="picture"
          onClick={() => {
            void loadToShow().then(setShown);
          }}
        >
          <Preview file={file} isHidden={hidesPreview} />
          <span className="picture-label">
            <Icon name={isLoading ? 'clock' : kind === 'video' ? 'play' : 'eye'} />
            {isLoading ? 'Loading' : `Open ${KIND_NAMES[kind].toLowerCase()}`}
            {kind === 'video' && file.duration !== undefined && ` ${formatDuration(file.duration)}`}
          </span>
        </button>
      ) : kind === 'document' ? (
        <button type="button" className="document" onClick={() => void save()}>
          <Icon name="file" />
          <span className="document-text">
            <strong>{name || 'File without a name'}</strong>
            <span>{isLoading ? 'Loading' : `Save, ${describeSize(file.size)}`}</span>
          </span>
          <Icon name="download" />
        </button>
      ) : (
        <Player file={file} isLoading={isLoading} onLoad={loadToShow} />
      )}
      {problem && (
        <p className="attachment-problem" role="alert">
          {problem}{' '}
          {kind !== 'document' && problem.startsWith('This is not') && (
            <button type="button" className="text-button" onClick={() => void save()}>
              Save file anyway
            </button>
          )}
        </p>
      )}
      {shown && (
        <Viewer
          file={file}
          {...shown}
          onSave={() => void save()}
          onClose={() => {
            setShown(undefined);
          }}
        />
      )}
    </div>
  );
}

function Preview({ file, isHidden }: { file: FileReference; isHidden: boolean }) {
  const { kind, preview, width = 4, height = 3 } = file;
  const content = useMemo(
    () => (preview === undefined || isHidden ? undefined : fromBase64(preview)),
    [preview, isHidden],
  );
  // Very long or wide pictures would push everything else away.
  const ratio = Math.min(Math.max(width / height, 0.6), 2.2);
  const type = content && detectType(content);
  return (
    <span className="picture-frame" style={{ aspectRatio: ratio }}>
      {content && type?.startsWith('image/') ? (
        <BlobImage content={content} type={type} alt="" />
      ) : (
        <span className="picture-empty">
          {isHidden ? `${KIND_NAMES[kind]} from someone who is not a contact` : KIND_NAMES[kind]}
        </span>
      )}
    </span>
  );
}

function Viewer({
  file,
  content,
  type,
  onSave,
  onClose,
}: {
  file: FileReference;
  content: Bytes;
  type: string;
  onSave: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useGrowth(dialog); // Before it is shown.
  useShown(dialog);
  const name = file.name || KIND_NAMES[file.kind];
  return (
    <dialog ref={dialog} className="viewer" aria-label={name} onClose={onClose}>
      <div className="viewer-bar">
        <p>{name}</p>
        <button type="button" className="icon-button" onClick={onSave}>
          <Icon name="download" />
          <span className="visually-hidden">Save file</span>
        </button>
        <button type="button" className="icon-button" onClick={() => dialog.current?.close()}>
          <Icon name="close" />
          <span className="visually-hidden">Close</span>
        </button>
      </div>
      {file.kind === 'video' ? (
        <BlobVideo content={content} type={type} label={name} />
      ) : (
        <BlobImage content={content} type={type} alt={name} />
      )}
    </dialog>
  );
}

function explain(error: unknown, author: string): string {
  switch (error instanceof FileError ? error.reason : undefined) {
    case 'gone':
      return author === 'You'
        ? 'This file is neither in this browser nor on the server any more.'
        : `The server has deleted this file. Ask ${author} to send it again.`;
    case 'damaged':
      return 'This file is not the one that was sent, so it was not opened. Someone may have changed it.';
    case 'interrupted':
      return 'The download was interrupted. Try again.';
    case undefined:
      return 'This file could not be opened.';
  }
}
