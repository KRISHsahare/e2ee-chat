import type { ChatClient } from '../client/chat-client.ts';

interface KeyChangeWarningProps {
  client: ChatClient;
  peer: string;
  onCompare: () => void;
}

/** Takes the place of the message box until the user accepts the new keys. */
export function KeyChangeWarning({ client, peer, onCompare }: KeyChangeWarningProps) {
  return (
    <section className="key-change" role="alert">
      <h3>The keys for {peer} have changed</h3>
      <p>
        Someone may be pretending to be {peer} to read your messages. You cannot send anything until
        you accept the new keys.
      </p>
      <p>
        Meet or call {peer} first, and compare the new safety number. If the numbers differ, or{' '}
        {peer} knows nothing about new keys, do not accept.
      </p>
      <div className="key-change-actions">
        <button type="button" className="button" onClick={onCompare}>
          Show new safety number
        </button>
        <button
          type="button"
          className="button is-danger"
          onClick={() => void client.acceptNewKeys(peer)}
        >
          Accept new keys
        </button>
      </div>
    </section>
  );
}
