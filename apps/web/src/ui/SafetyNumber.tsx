import { Icon } from './Icon.tsx';
import { formatMoment } from './format.ts';
import { type RefObject, type SubmitEvent, useState } from 'react';
import type { ChatClient, ContactInfo } from '../client/chat-client.ts';
import { QrCode } from './QrCode.tsx';
import { useAttempt } from './attempt.ts';

interface SafetyNumberProps {
  client: ChatClient;
  peer: string;
  contact: ContactInfo;
  dialog: RefObject<HTMLDialogElement | null>;
}

/** Shows the number that proves both users have each other's real keys. */
export function SafetyNumber({ client, peer, contact, dialog }: SafetyNumberProps) {
  const { safetyNumber, isVerified, hasNewKeys } = contact;
  const attempt = useAttempt();
  const close = () => dialog.current?.close();

  return (
    <dialog ref={dialog} className="safety-number" aria-labelledby="safety-title">
      <h2 id="safety-title" tabIndex={-1}>
        Safety number with {peer}
      </h2>
      <p>
        {peer} can open the same screen. If both numbers are identical, nobody has swapped your
        keys.
      </p>
      <p>
        <strong>Compare them in person or on a call, not in this chat.</strong> Someone who swapped
        the keys could also change what you write here.
      </p>
      {isVerified && (
        <p className="check is-verified">
          <Icon name="shieldCheck" />
          <strong>
            You compared this number
            {contact.verifiedAt !== null && `, ${formatMoment(contact.verifiedAt)}`}
          </strong>
        </p>
      )}
      <QrCode text={safetyNumber} label="QR code with the safety number" />
      <p className="digits">
        {safetyNumber.match(/\d{5}/g)?.map((group, index) => (
          <span key={index}>{group} </span>
        ))}
      </p>
      <p className="hint">The QR code contains the same digits. Any phone camera can read it.</p>
      {/* The dialog stays in the page, but a result is only true for the number it was made for. */}
      <CompareForm key={safetyNumber} client={client} peer={peer} hasNewKeys={hasNewKeys} />
      <div className="dialog-actions">
        <button type="button" className="button is-quiet" onClick={close}>
          Close
        </button>
        {!isVerified && !hasNewKeys && (
          <button
            type="button"
            className="button"
            onClick={() => {
              attempt(client.markVerified(peer));
              close();
            }}
          >
            Mark as verified
          </button>
        )}
      </div>
    </dialog>
  );
}

const RESULTS = {
  same: 'The numbers are the same.',
  different:
    'The numbers are different. Check that nothing is mistyped. If they really differ, someone may be reading your messages, so do not send anything private.',
  incomplete: 'That is not a whole safety number. It has 60 digits.',
};

/** For a number that came another way, because comparing 60 digits by eye is easy to get wrong. */
function CompareForm({
  client,
  peer,
  hasNewKeys,
}: {
  client: ChatClient;
  peer: string;
  hasNewKeys: boolean;
}) {
  const attempt = useAttempt();
  const [typed, setTyped] = useState('');
  const [result, setResult] = useState<keyof typeof RESULTS>();
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    attempt(client.compareSafetyNumber(peer, typed).then(setResult));
  };

  return (
    <form className="form compare" onSubmit={submit}>
      <label htmlFor="their-number">Or enter the number from {peer}</label>
      <input
        id="their-number"
        value={typed}
        inputMode="numeric"
        autoComplete="off"
        aria-describedby="compare-result"
        onChange={({ target }) => {
          setTyped(target.value);
          setResult(undefined);
        }}
      />
      <p
        id="compare-result"
        className={result === 'same' ? 'check is-verified' : 'check error'}
        role="alert"
      >
        {result && <Icon name={result === 'same' ? 'shieldCheck' : 'shieldAlert'} />}
        {result && RESULTS[result]}
        {result === 'same' && hasNewKeys && ' You can accept the new keys.'}
      </p>
      <button type="submit" className="button is-quiet">
        Compare
      </button>
    </form>
  );
}
