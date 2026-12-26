import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import type { NewDeviceLinking } from '../client/linking.ts';
import { Icon } from './Icon.tsx';
import { useLinking } from './hooks.ts';
import { canScan, startScanner } from './scanner.ts';
import { LINK_PROBLEMS } from './texts.ts';

interface LinkFormProps {
  onLink: (code: string) => void;
  onBack: () => void;
}

/** On a new device: takes the code from the first one. */
export function LinkForm({ onLink, onBack }: LinkFormProps) {
  const [code, setCode] = useState('');
  const [hasScanner, setHasScanner] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  useEffect(() => {
    let isCurrent = true;
    void canScan().then((can) => {
      if (isCurrent) setHasScanner(can);
    });
    return () => {
      isCurrent = false;
    };
  }, []);

  return (
    <form
      className="sign-up-form"
      noValidate
      onSubmit={(event: SubmitEvent) => {
        event.preventDefault();
        if (code.trim() !== '') onLink(code);
      }}
    >
      <h2>Link this browser</h2>
      <p>
        On your first device, open Security and choose “Link a device”. It shows a code for this
        browser.
      </p>
      <label htmlFor="link-code">Linking code</label>
      <input
        id="link-code"
        value={code}
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        autoFocus
        aria-describedby="link-code-hint"
        onChange={({ target }) => {
          setCode(target.value);
        }}
      />
      <p id="link-code-hint" className="hint">
        32 letters and digits. Small letters, spaces and dashes do not matter.
      </p>
      {isScanning ? (
        <Scanner
          onFound={onLink}
          onClose={() => {
            setIsScanning(false);
          }}
        />
      ) : (
        hasScanner && (
          <button
            type="button"
            className="button is-quiet"
            onClick={() => {
              setIsScanning(true);
            }}
          >
            Scan with the camera
          </button>
        )
      )}
      <p className="hint">
        This browser makes its own keys. The private keys of your first device stay there. From then
        on, this browser gets and sends messages by itself.
      </p>
      <div className="button-row">
        <button type="submit" className="button">
          Continue
        </button>
        <button type="button" className="button is-quiet" onClick={onBack}>
          Back
        </button>
      </div>
    </form>
  );
}

function Scanner({ onFound, onClose }: { onFound: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const found = useRef(onFound);
  useEffect(() => {
    found.current = onFound;
  });
  useEffect(() => {
    if (!video.current) return;
    return startScanner(
      video.current,
      (code) => {
        found.current(code);
      },
      () => {
        setHasFailed(true);
      },
    );
  }, []);
  return (
    <div className="scanner">
      {hasFailed ? (
        <p className="error" role="alert">
          The camera cannot be used here. Type the code instead.
        </p>
      ) : (
        <>
          <video ref={video} muted playsInline aria-label="Camera picture" />
          <p className="hint" role="status">
            Hold the QR code in front of the camera. The picture stays on this device.
          </p>
        </>
      )}
      <button type="button" className="button is-quiet" onClick={onClose}>
        Close the camera
      </button>
    </div>
  );
}

/** From the code until this browser is linked. */
export function LinkingScreen({
  linking,
  onBack,
}: {
  linking: NewDeviceLinking;
  onBack: () => void;
}) {
  const { step = { name: 'starting' }, isOffline } = useLinking(linking);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [step.name]);
  const title = (text: string) => (
    <h1 ref={heading} tabIndex={-1}>
      {text}
    </h1>
  );
  const offline = isOffline && (
    <p className="hint" role="status">
      No connection. The app keeps trying.
    </p>
  );
  const cancel = (
    <button
      type="button"
      className="button is-quiet"
      onClick={() => {
        linking.cancel();
      }}
    >
      Cancel
    </button>
  );

  switch (step.name) {
    case 'number':
      return (
        <main className="notice-screen">
          {title('Type this number on your first device')}
          <p>
            It is for linking this browser to the account <strong>{step.username}</strong>.
          </p>
          <p className="digits">
            {step.number.match(/\d{5}/g)?.map((group, index) => (
              <span key={index}>{group} </span>
            ))}
          </p>
          <p>
            Only type it on a device of your own. If that is not your account, or somebody else sent
            you the code, cancel.
          </p>
          {offline}
          {cancel}
        </main>
      );
    case 'cancelled':
    case 'failed':
      return (
        <main className="notice-screen">
          {title(step.name === 'failed' ? 'This browser was not linked' : 'Linking was cancelled')}
          <p>
            {step.name === 'failed' ? LINK_PROBLEMS[step.problem] : 'The code no longer works.'}
          </p>
          <button type="button" className="button" onClick={onBack}>
            <Icon name="back" />
            Back to the start
          </button>
        </main>
      );
    default:
      return (
        <main className="notice-screen">
          {title(step.name === 'joining' ? 'Logging in' : 'Making keys for this browser')}
          <p>
            {step.name === 'joining'
              ? 'Your first device agreed. This browser checked the list that it signed.'
              : 'They are made here and never leave this browser.'}
          </p>
          {offline}
          {step.name === 'starting' && cancel}
        </main>
      );
  }
}
