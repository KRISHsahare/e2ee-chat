import { type KeyboardEvent, type SubmitEvent, useEffect, useRef, useState } from 'react';
import type { ChatClient, NewFile } from '../client/chat-client.ts';
import { SendError } from '../client/errors.ts';
import type { ChatMessage } from '../client/key-store.ts';
import { VoiceRecorder } from '../media/recorder.ts';
import { Icon } from './Icon.tsx';
import { Recorder } from './Recorder.tsx';
import { MAX_FILES, SendFiles } from './SendFiles.tsx';
import { excerpt } from './texts.ts';

/** Unsent text for each conversation, while the page is open. */
const drafts = new Map<string, string>();

/** For when the account is deleted, so that the next one in this tab does not see them. */
export const forgetDrafts = () => {
  drafts.clear();
};

export const forgetDraft = (peer: string) => drafts.delete(peer);

/** On-screen keyboards have no Shift and Enter, so there Enter has to start a new line. */
const hasKeyboard = () => matchMedia('(pointer: fine)').matches;

interface ComposerProps {
  client: ChatClient;
  peer: string;
  /** What the message box is called. */
  name: string;
  /** The message that this answers. */
  replyTo?: (ChatMessage & { author: string }) | undefined;
  /** Our message whose text is changed, instead of writing a new one. */
  editing?: ChatMessage | undefined;
  /** Ends answering or editing. */
  onCancel: () => void;
  onSent: () => void;
}

/** Give it a new key when "editing" changes, so that it starts with the right text. */
export function Composer({
  client,
  peer,
  name,
  replyTo,
  editing,
  onCancel,
  onSent,
}: ComposerProps) {
  const [text, setText] = useState(editing?.text ?? drafts.get(peer) ?? '');
  const [error, setError] = useState<string | null>(null);
  /** With a new number each time, because the dialog before may still be leaving. */
  const [chosen, setChosen] = useState<{ number: number; files: File[] }>();
  const [isRecording, setIsRecording] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  // On touch screens this would open the keyboard over the conversation.
  useEffect(() => {
    if (hasKeyboard()) input.current?.focus();
  }, []);
  const hasContext = replyTo !== undefined || editing !== undefined;
  useEffect(() => {
    if (hasContext) input.current?.focus();
  }, [hasContext]);

  const update = (value: string) => {
    if (!editing) drafts.set(peer, value);
    setText(value);
    setError(null);
  };

  const choose = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    if (list.length > MAX_FILES) {
      setError(`Choose at most ${String(MAX_FILES)} files at a time.`);
      return;
    }
    setError(null);
    setChosen({ number: (chosen?.number ?? 0) + 1, files: [...list] });
  };

  /** The text belongs to the first one. */
  const sendFiles = async (ready: NewFile[], caption: string) => {
    if (caption === '' || caption === text) update('');
    try {
      for (const [index, file] of ready.entries()) {
        const options = index === 0 && replyTo?.id ? { replyTo: replyTo.id } : {};
        await client.sendFile(peer, file, index === 0 ? caption : '', options);
      }
      onCancel();
      onSent();
    } catch (reason) {
      if (caption !== '') update(caption);
      setError(explain(reason));
    }
  };

  const send = async () => {
    if (text.trim() === '') return;
    // Cleared at once, so pressing Enter twice cannot send it twice.
    update('');
    try {
      if (editing) {
        if (text !== editing.text) await client.editMessage(peer, editing.seq, text);
        onCancel();
        return;
      }
      await client.send(peer, text, replyTo?.id ? { replyTo: replyTo.id } : {});
      onCancel();
      onSent();
    } catch (reason) {
      update(text);
      setError(explain(reason));
    }
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    void send();
    input.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && hasContext) {
      onCancel();
      return;
    }
    // While composing, for example in Japanese, Enter accepts a word.
    const isPlainEnter = event.key === 'Enter' && !event.shiftKey;
    if (isPlainEnter && !event.nativeEvent.isComposing && hasKeyboard()) {
      event.preventDefault();
      void send();
    }
  };

  if (isRecording) {
    const close = () => {
      setIsRecording(false);
    };
    return (
      <div className="composer">
        <Recorder
          onCancel={close}
          onSend={(file) => {
            close();
            void sendFiles([file], '');
          }}
        />
      </div>
    );
  }

  const canRecord = !editing && text === '' && VoiceRecorder.isSupported();
  return (
    <>
      <form className={editing ? 'composer is-editing' : 'composer'} onSubmit={submit}>
        {(replyTo ?? editing) && (
          <div className="composer-context">
            <Icon name={replyTo ? 'reply' : 'edit'} />
            <p>
              <strong>{replyTo ? `Reply to ${replyTo.author}` : 'Edit your message'}</strong>
              <span className="quote-text">{excerpt(replyTo ?? editing ?? { text: '' })}</span>
            </p>
            <button type="button" className="icon-button" onClick={onCancel}>
              <Icon name="close" />
              <span className="visually-hidden">Cancel</span>
            </button>
          </div>
        )}
        <label htmlFor="message" className="visually-hidden">
          {editing ? 'Edit your message' : `Message to ${name}`}
        </label>
        {!editing && (
          <>
            <button type="button" className="icon-button" onClick={() => picker.current?.click()}>
              <Icon name="attach" />
              <span className="visually-hidden">Attach files</span>
            </button>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              aria-label="Files to send"
              onChange={({ target }) => {
                choose(target.files);
                target.value = ''; // So that the same file can be chosen again.
              }}
            />
          </>
        )}
        <textarea
          ref={input}
          id="message"
          rows={1}
          value={text}
          onChange={(event) => {
            update(event.target.value);
            // Not worth a word if it fails: it only tells that we are writing.
            if (!editing && event.target.value !== '') {
              void client.startedTyping(peer).catch(() => undefined);
            }
          }}
          onKeyDown={onKeyDown}
          onPaste={(event) => {
            if (editing || event.clipboardData.files.length === 0) return;
            event.preventDefault();
            choose(event.clipboardData.files);
          }}
          placeholder="Write a message"
          dir="auto"
          aria-describedby="composer-hint composer-error"
        />
        {canRecord ? (
          <button
            key="record"
            type="button"
            className="button send"
            onClick={() => {
              setIsRecording(true);
            }}
          >
            <Icon name="mic" />
            <span className="visually-hidden">Record a voice message</span>
          </button>
        ) : (
          <button key="send" type="submit" className="button send">
            <Icon name={editing ? 'check' : 'send'} />
            <span className="visually-hidden">{editing ? 'Save' : 'Send'}</span>
          </button>
        )}
        <p id="composer-hint" className="hint">
          {editing ? 'Enter saves. Escape cancels.' : 'Enter sends.'} Shift and Enter starts a new
          line.
        </p>
        <p id="composer-error" className="error" role="alert">
          {error}
        </p>
      </form>
      {chosen && (
        <SendFiles
          key={chosen.number}
          files={chosen.files}
          text={text}
          onSend={(ready, caption) => void sendFiles(ready, caption)}
          onClose={() => {
            setChosen((now) => (now === chosen ? undefined : now));
          }}
        />
      )}
    </>
  );
}

const explain = (reason: unknown) =>
  reason instanceof SendError
    ? `${reason.message}.`
    : 'The message could not be saved in this browser. Check that the disk is not full, then try again.';
