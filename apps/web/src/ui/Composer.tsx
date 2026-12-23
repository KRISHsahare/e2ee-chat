import { type KeyboardEvent, type SubmitEvent, useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { SendError } from '../client/errors.ts';
import { Icon } from './Icon.tsx';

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
  onSent: () => void;
}

export function Composer({ client, peer, onSent }: ComposerProps) {
  const [text, setText] = useState(drafts.get(peer) ?? '');
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // On touch screens this would open the keyboard over the conversation.
  useEffect(() => {
    if (hasKeyboard()) input.current?.focus();
  }, []);

  const update = (value: string) => {
    drafts.set(peer, value);
    setText(value);
    setError(null);
  };

  const send = async () => {
    if (text.trim() === '') return;
    // Cleared at once, so pressing Enter twice cannot send it twice.
    update('');
    try {
      await client.send(peer, text);
      onSent();
    } catch (reason) {
      update(text);
      setError(
        reason instanceof SendError
          ? 'This message is too long. Split it into shorter ones.'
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
    // While composing, for example in Japanese, Enter accepts a word.
    const isPlainEnter = event.key === 'Enter' && !event.shiftKey;
    if (isPlainEnter && !event.nativeEvent.isComposing && hasKeyboard()) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <form className="composer" onSubmit={submit}>
      <label htmlFor="message" className="visually-hidden">
        Message to {peer}
      </label>
      <textarea
        ref={input}
        id="message"
        rows={1}
        value={text}
        onChange={(event) => {
          update(event.target.value);
        }}
        onKeyDown={onKeyDown}
        placeholder="Write a message"
        dir="auto"
        aria-describedby="composer-hint composer-error"
      />
      <button type="submit" className="button send">
        <Icon name="send" />
        <span className="visually-hidden">Send</span>
      </button>
      <p id="composer-hint" className="hint">
        Enter sends. Shift and Enter starts a new line.
      </p>
      <p id="composer-error" className="error" role="alert">
        {error}
      </p>
    </form>
  );
}
