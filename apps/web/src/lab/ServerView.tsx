import { type SubmitEvent, useState } from 'react';
import { toHex } from '../client/encoding.ts';
import { Demo } from './Demo.tsx';
import type { SampleChat } from './sample-chat.ts';
import {
  type StoredRecord,
  ciphertextStart,
  paddedSize,
  paddingOf,
  readableParts,
  storeOnServer,
} from './stored-record.ts';

export interface Delivery {
  text: string;
  record: StoredRecord;
}

export async function deliver(chat: SampleChat, text: string, seq: number): Promise<Delivery> {
  const { message } = await chat.send('alice', text);
  return { text: await chat.receive(message), record: storeOnServer(message, seq) };
}

export function ServerView({ chat, first }: { chat: SampleChat; first: Delivery }) {
  const [draft, setDraft] = useState(first.text);
  const [{ text, record }, setDelivery] = useState(first);
  const header = readableParts(record);
  const start = ciphertextStart(record.payload, text);

  const send = async (event: SubmitEvent) => {
    event.preventDefault();
    if (draft.trim() === '') return;
    setDelivery(await deliver(chat, draft, record.seq + 1));
  };

  return (
    <Demo
      title="What the server sees"
      explanation={
        <>
          <p>
            Write as Alice. The server has to store the message until Bob’s device confirms it, so
            this is what someone who steals the database gets.
          </p>
          <p>
            The words are hidden, but <strong>not who writes to whom, when, and how much</strong>.
            The server also sees IP addresses and who is online, which are not part of this record.
          </p>
        </>
      }
    >
      <form className="lab-form" onSubmit={(event) => void send(event)}>
        <label htmlFor="lab-text">Message from Alice to Bob</label>
        <input
          id="lab-text"
          value={draft}
          maxLength={200}
          autoComplete="off"
          onChange={(event) => {
            setDraft(event.target.value);
          }}
        />
        <button type="submit" className="button">
          Send
        </button>
      </form>

      <div className="views">
        <div>
          <h3>Alice and Bob see</h3>
          <p className="plaintext" data-testid="plaintext" aria-live="polite">
            {text}
          </p>
        </div>
        <div>
          <h3>The server stores</h3>
          <dl className="record" data-testid="record">
            <Row name="seq" value={String(record.seq)} meaning="The order of arrival" />
            <Row name="id" value={record.id} meaning="Random" />
            <Row name="sender_id" value={String(record.sender_id)} meaning="Visible: alice" />
            <Row name="recipient_id" value={String(record.recipient_id)} meaning="Visible: bob" />
            <Row
              name="device_id"
              value={String(record.device_id)}
              meaning="Visible: bob’s only device"
            />
            <Row
              name="queued_at"
              value={String(record.queued_at)}
              meaning={`Visible: ${new Date(record.queued_at).toLocaleString()}`}
            />
            <Row
              name="payload, header"
              value={`${toHex(record.payload.slice(0, 24))}… (${String(start)} bytes)`}
              meaning={`Visible: both names again, Alice’s clock, public keys, and that this is message ${String(header.ratchet.counter + 1)} in a row from her`}
            />
            <Row
              name="payload, text"
              value={`${toHex(record.payload.slice(start, start + 48))}… (${String(record.payload.length - start)} bytes)`}
              meaning={`Encrypted, with ${String(paddingOf(text))} bytes of padding. Its size shows only that the text fits into ${String(paddedSize(text))} bytes`}
              isEncrypted
            />
          </dl>
        </div>
      </div>
    </Demo>
  );
}

interface RowProps {
  name: string;
  value: string;
  meaning: string;
  isEncrypted?: boolean;
}

function Row({ name, value, meaning, isEncrypted = false }: RowProps) {
  return (
    <div className={isEncrypted ? 'is-encrypted' : undefined}>
      <dt>{name}</dt>
      <dd className="bytes">{value}</dd>
      <dd className="hint">{meaning}</dd>
    </div>
  );
}
