import { useState } from 'react';
import { Demo } from './Demo.tsx';
import type { KeyFingerprints, SampleChat } from './sample-chat.ts';

export interface RatchetStep extends KeyFingerprints {
  from: 'alice' | 'bob';
}

const NAMES = { alice: 'Alice', bob: 'Bob' };

export async function nextStep(chat: SampleChat, from: RatchetStep['from']): Promise<RatchetStep> {
  const { message, keys } = await chat.send(from, 'Hello');
  await chat.receive(message);
  return { from, ...keys };
}

/** What the highlights show, for screen readers. */
function describeStep(steps: RatchetStep[]): string {
  const [previous, step] = steps.slice(-2);
  if (!previous || !step) return '';
  const changed = previous.rootKey === step.rootKey ? 'message key' : 'keys in every column';
  return `Message ${String(steps.length)} from ${NAMES[step.from]}: new ${changed}`;
}

export function KeyRatchet({ chat, first }: { chat: SampleChat; first: RatchetStep }) {
  const [steps, setSteps] = useState([first]);
  const [isBusy, setIsBusy] = useState(false);

  const send = async (from: RatchetStep['from']) => {
    if (isBusy) return;
    setIsBusy(true);
    const step = await nextStep(chat, from);
    setSteps((before) => [...before, step]);
    setIsBusy(false);
  };

  return (
    <Demo
      title="Key ratchet"
      explanation={
        <>
          <p>
            Send a few messages and watch the keys. Each code is a short fingerprint of a key, not
            the key itself. New ones are highlighted.
          </p>
          <p>
            <strong>Every message has its own key</strong>, so a stolen one opens only that message.
          </p>
          <p>
            When the other person answers, new random keys are mixed in. After a few messages in
            both directions, someone who only copied the earlier keys is locked out.
          </p>
        </>
      }
    >
      <div className="lab-buttons">
        <button type="button" className="button" onClick={() => void send('alice')}>
          Alice sends
        </button>
        <button type="button" className="button is-quiet" onClick={() => void send('bob')}>
          Bob sends
        </button>
      </div>
      <p className="visually-hidden" aria-live="polite">
        {steps.length > 1 && describeStep(steps)}
      </p>
      <div className="table-scroller" role="region" aria-label="Keys for each message" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">Message</th>
              <th scope="col">Message key</th>
              <th scope="col">Root key</th>
              <th scope="col">Sender’s ratchet key</th>
            </tr>
          </thead>
          <tbody>
            {steps.map((step, index) => {
              const previous = steps[index - 1];
              const cell = (key: keyof KeyFingerprints) => (
                <td className="bytes">
                  {previous?.[key] === step[key] ? step[key] : <mark>{step[key]}</mark>}
                </td>
              );
              return (
                <tr key={index}>
                  <th scope="row">
                    {index + 1}, {NAMES[step.from]}
                  </th>
                  {cell('messageKey')}
                  {cell('rootKey')}
                  {cell('ratchetKey')}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Demo>
  );
}
