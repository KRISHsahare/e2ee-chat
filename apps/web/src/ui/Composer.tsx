import { type KeyboardEvent, type SubmitEvent, useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { SendError } from '../client/errors.ts';
import type { ChatMessage } from '../client/key-store.ts';
import { Icon } from './Icon.tsx';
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
  const input = useRef<HTMLTextAreaElement>(null);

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
      setError(
        reason instanceof SendError
          ? `${reason.message}.`
          : 'The message could not be saved in this browser. Free some space and try again.',
      );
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

  return (
    <form className="composer" onSubmit={submit}>
      {(replyTo ?? editing) && (
        <div className="composer-context">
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
        placeholder="Write a message"
        dir="auto"
        aria-describedby="composer-hint composer-error"
      />
      <button type="submit" className="button send">
        <Icon name={editing ? 'check' : 'send'} />
        <span className="visually-hidden">{editing ? 'Save' : 'Send'}</span>
      </button>
      <p id="composer-hint" className="hint">
        {editing ? 'Enter saves. Escape cancels.' : 'Enter sends.'} Shift and Enter starts a new
        line.
      </p>
      <p id="composer-error" className="error" role="alert">
        {error}
      </p>
    </form>
  );
}
