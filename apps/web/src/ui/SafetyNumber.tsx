import { type RefObject, useMemo } from 'react';
import { encode } from 'uqr';
import type { ChatClient, ContactInfo } from '../client/chat-client.ts';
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
      <h2 id="safety-title">Safety number with {peer}</h2>
      <p>
        {peer} can open the same screen. If both numbers are identical, nobody has swapped your
        keys.
      </p>
      <p>
        <strong>Compare them in person or on a call, not in this chat.</strong> Someone who swapped
        the keys could also change what you write here.
      </p>
      <QrCode text={safetyNumber} />
      <p className="digits">
        {safetyNumber.match(/\d{5}/g)?.map((group, index) => (
          <span key={index}>{group} </span>
        ))}
      </p>
      <p className="hint">The QR code contains the same digits. Any phone camera can read it.</p>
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

/** Drawn as one SVG path, because the security policy does not allow generated images. */
function QrCode({ text }: { text: string }) {
  const { size, data } = useMemo(() => encode(text, { border: 4 }), [text]);
  const path = data
    .flatMap((row, y) =>
      row.map((isDark, x) => (isDark ? `M${String(x)} ${String(y)}h1v1h-1z` : '')),
    )
    .join('');
  return (
    <svg
      className="qr-code"
      viewBox={`0 0 ${String(size)} ${String(size)}`}
      role="img"
      aria-label="QR code with the safety number"
    >
      <path d={path} />
    </svg>
  );
}
