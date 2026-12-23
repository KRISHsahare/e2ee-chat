import { type Bytes, DecryptionError } from '@e2ee-chat/crypto';
import { useState } from 'react';
import { Demo } from './Demo.tsx';
import { Outcome } from './Outcome.tsx';
import type { SampleChat } from './sample-chat.ts';

/** One attempt to deliver the message. Null means that it was rejected. */
type Attempt = string | null;

export function Replay({ chat, message }: { chat: SampleChat; message: Bytes }) {
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const last = attempts.at(-1);

  const send = async () => {
    let attempt: Attempt;
    try {
      attempt = await chat.receive(message);
    } catch (error) {
      if (!(error instanceof DecryptionError)) throw error;
      attempt = null;
    }
    setAttempts((before) => [...before, attempt]);
  };

  return (
    <Demo
      title="Replay"
      explanation={
        <>
          <p>
            The server keeps a copy of a genuine message and delivers it a second time. Nothing in
            it was changed, so its seal is still valid.
          </p>
          <p>
            It fails because <strong>Bob’s key for that message is deleted after one use</strong>.
            The chat also remembers message IDs and drops repeats before trying to decrypt them.
          </p>
        </>
      }
    >
      <button type="button" className="button" onClick={() => void send()}>
        {attempts.length === 0 ? 'Deliver the message' : 'Deliver the same message again'}
      </button>
      {last === undefined ? (
        <p className="hint">Bob has not received anything yet.</p>
      ) : last === null ? (
        <Outcome attack="blocked" title={`Rejected on attempt ${String(attempts.length)}`}>
          The key for this message no longer exists. Bob still has the message only once.
        </Outcome>
      ) : (
        <Outcome title="Accepted on attempt 1">Bob reads: {last}</Outcome>
      )}
    </Demo>
  );
}
