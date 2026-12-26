import { type RefObject, type SubmitEvent, useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import type { OwnDevice, OwnDevices } from '../client/devices.ts';
import { WrongPassphraseError } from '../client/errors.ts';
import type { FirstDeviceLinking, FirstDeviceStep } from '../client/linking.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Icon } from './Icon.tsx';
import { QrCode } from './QrCode.tsx';
import { formatMoment, formatTime } from './format.ts';
import { useLinking } from './hooks.ts';
import { LINK_PROBLEMS } from './texts.ts';

const NUMBER_DIGITS = 20;

/** Enough to tell two devices apart. The other device shows the same. */
export const shortId = (id: string) => `${id.slice(0, 4)} ${id.slice(4, 8)}`;

export function deviceState({ isReady, isConnected }: OwnDevice): string {
  if (isConnected) return 'Connected now';
  return isReady ? 'Not connected' : 'Never finished linking';
}

/** The devices of this account, on the first one. Not shown where linking is switched off. */
export function Devices({ client, own }: { client: ChatClient; own: OwnDevices }) {
  const [linking, setLinking] = useState<FirstDeviceLinking>();
  const [removing, setRemoving] = useState<OwnDevice>();
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle');
  const linkDialog = useRef<HTMLDialogElement>(null);
  const removeDialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  const remove = async (id: string) => {
    setState('busy');
    try {
      await client.removeDevice(id);
      setState('done');
      title.current?.focus({ preventScroll: true }); // Its button is gone.
    } catch (error) {
      console.error(error);
      setState('failed');
    }
  };

  return (
    <section className="panel" aria-labelledby="devices-title">
      <h3 ref={title} id="devices-title" tabIndex={-1}>
        Devices
      </h3>
      <p>
        A linked device has its own keys, and gets and sends messages by itself.{' '}
        {own.canManage
          ? 'Only this browser, your first device, can add or remove others.'
          : 'Only your first device can add or remove devices. This browser checks its signature.'}
      </p>
      <ul className="logins">
        {own.devices.map((device) => (
          <li key={device.id}>
            <Icon name="device" />
            <p>
              <strong>
                {device.isCurrent
                  ? 'This browser'
                  : device.isFirst
                    ? 'First device'
                    : 'Linked device'}
              </strong>
              <span className="hint">
                ID {shortId(device.id)}. {deviceState(device)}
                {!device.isFirst &&
                  device.addedAt !== null &&
                  `. Linked ${formatMoment(device.addedAt)}`}
              </span>
            </p>
            {own.canManage && !device.isFirst && (
              <button
                type="button"
                className="button is-quiet"
                aria-disabled={state === 'busy'}
                onClick={() => {
                  if (state === 'busy') return;
                  setRemoving(device);
                  removeDialog.current?.showModal();
                }}
              >
                {state === 'busy' && removing?.id === device.id ? 'Removing' : 'Remove'}
                <span className="visually-hidden"> device {shortId(device.id)}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
      {state === 'done' && (
        <p className="confirmation" role="status">
          The device was removed. It can no longer log in.
        </p>
      )}
      {state === 'failed' && (
        <p className="error" role="alert">
          The server did not confirm this, so the device may still be able to log in. The app tries
          again at the next connection.
        </p>
      )}
      {own.canManage && (
        <button
          type="button"
          className="button"
          disabled={!own.hasRoom}
          onClick={() => {
            setState('idle');
            linkDialog.current?.showModal();
          }}
        >
          <Icon name="plus" />
          Link a device
        </button>
      )}
      {own.canManage && !own.hasRoom && (
        <p className="hint">This server allows no more devices. Remove one to link another.</p>
      )}
      <LinkDialog client={client} dialog={linkDialog} linking={linking} onChange={setLinking} />
      <ConfirmDialog
        dialog={removeDialog}
        title="Remove this device?"
        confirm="Remove device"
        cancel="Keep it"
        onConfirm={() => {
          if (removing) void remove(removing.id);
        }}
      >
        <p>
          Device {removing && shortId(removing.id)} is logged out and gets nothing that is sent from
          then on. Messages that it already has stay on it, and nobody can take them back. It can be
          linked as a new device later.
        </p>
      </ConfirmDialog>
    </section>
  );
}

interface LinkDialogProps {
  client: ChatClient;
  dialog: RefObject<HTMLDialogElement | null>;
  linking: FirstDeviceLinking | undefined;
  onChange: (linking: FirstDeviceLinking | undefined) => void;
}

function LinkDialog({ client, dialog, linking, onChange }: LinkDialogProps) {
  const { step } = useLinking(linking);
  const heading = useRef<HTMLHeadingElement>(null);
  // Leaving the page cancels it, unless the user has agreed already.
  useEffect(() => () => linking?.cancel(), [linking]);
  useEffect(() => {
    // What had the focus is gone after each step.
    if (step && dialog.current?.open) heading.current?.focus();
  }, [step?.name, dialog]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <dialog
      ref={dialog}
      aria-labelledby="link-title"
      onClose={() => {
        linking?.cancel();
        // The dialog would show the beginning while it fades out, but nothing else is left.
        if (!step || !isWorking(step)) onChange(undefined);
      }}
    >
      <h2 ref={heading} id="link-title" tabIndex={-1}>
        {step ? TITLES[step.name] : 'Link a device'}
      </h2>
      {linking && step ? (
        <LinkStep
          linking={linking}
          onClose={() => dialog.current?.close()}
          onAgain={() => {
            onChange(undefined);
          }}
        />
      ) : (
        <StartForm client={client} onStart={onChange} onClose={() => dialog.current?.close()} />
      )}
    </dialog>
  );
}

const isWorking = ({ name }: FirstDeviceStep) => name === 'saving' || name === 'waiting';

const TITLES: Record<FirstDeviceStep['name'], string> = {
  starting: 'Link a device',
  code: 'Enter this code on the new device',
  compare: 'Compare the numbers',
  saving: 'Adding the device',
  waiting: 'Waiting for the new device',
  linked: 'The device is linked',
  cancelled: 'Linking was cancelled',
  failed: 'The device was not linked',
};

function StartForm({
  client,
  onStart,
  onClose,
}: {
  client: ChatClient;
  onStart: (linking: FirstDeviceLinking) => void;
  onClose: () => void;
}) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (isBusy) return;
    setIsBusy(true); // Checking a passphrase takes a moment.
    try {
      onStart(await client.startLinking(passphrase));
    } catch (reason) {
      if (!(reason instanceof WrongPassphraseError)) console.error(reason);
      setError(
        reason instanceof WrongPassphraseError
          ? 'That is not your passphrase.'
          : 'That did not work. Close this window and try again.',
      );
      setIsBusy(false);
    }
  };
  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      <p>
        Open this site on the new device and choose “Link this browser”. This browser then shows a
        code for it.
      </p>
      <p>
        <strong>Only do this with a device of your own that is in front of you.</strong> Nobody else
        ever needs this code. If someone asks you for it, they want your account.
      </p>
      {client.hasPassphrase && (
        <>
          <label htmlFor="link-passphrase">Your passphrase</label>
          <input
            id="link-passphrase"
            type="password"
            value={passphrase}
            autoComplete="current-password"
            aria-describedby="link-error"
            onChange={({ target }) => {
              setPassphrase(target.value);
              setError('');
            }}
          />
        </>
      )}
      <p id="link-error" className="error" role="alert">
        {error}
      </p>
      <div className="dialog-actions">
        <button type="button" className="button is-quiet" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="button" aria-disabled={isBusy}>
          {isBusy ? 'Checking' : 'Show the code'}
        </button>
      </div>
    </form>
  );
}

function LinkStep({
  linking,
  onClose,
  onAgain,
}: {
  linking: FirstDeviceLinking;
  onClose: () => void;
  onAgain: () => void;
}) {
  const { step = { name: 'starting' }, isOffline } = useLinking(linking);
  const close = (label: string) => (
    <button type="button" className="button is-quiet" onClick={onClose}>
      {label}
    </button>
  );
  const offline = isOffline && (
    <p className="hint" role="status">
      No connection. The app keeps trying.
    </p>
  );

  switch (step.name) {
    case 'starting':
      return (
        <>
          <p>Asking the server.</p>
          {offline}
          <div className="dialog-actions">{close('Cancel')}</div>
        </>
      );
    case 'code':
      return (
        <>
          <p>
            Scan it with AEGIS on the new device, or type it there. A normal camera app only shows
            the text.
          </p>
          <QrCode text={step.code} label="QR code with the linking code" />
          <p className="link-code">{step.code}</p>
          <p className="hint">
            It works once, until {formatTime(step.expiresAt)}. Do not send it to anyone.
          </p>
          {offline}
          <div className="dialog-actions">{close('Cancel')}</div>
        </>
      );
    case 'compare':
      return <CompareForm linking={linking} wrongNumbers={step.wrongNumbers} onClose={onClose} />;
    case 'saving':
    case 'waiting':
      return (
        <>
          <p role="status">
            {step.name === 'saving'
              ? 'Signing the new list of your devices and giving it to the server.'
              : 'The list is saved. The new device still has to check it and log in.'}
          </p>
          {offline}
          <p className="hint">
            It is not linked yet. You can close this window, and the app goes on.
          </p>
          <div className="dialog-actions">{close('Close')}</div>
        </>
      );
    case 'linked':
      return (
        <>
          <p role="status">
            It checked your list of devices, logged in, and answered with its own key. You can
            remove it here at any time.
          </p>
          <p className="hint">
            New messages go to both devices. If you chose to copy your chats, they arrive in a
            moment. Leave this app open until they are there.
          </p>
          <div className="dialog-actions">{close('Done')}</div>
        </>
      );
    case 'cancelled':
    case 'failed':
      return (
        <>
          <p role="alert">
            {step.name === 'failed' ? LINK_PROBLEMS[step.problem] : 'The code no longer works.'}
          </p>
          <div className="dialog-actions">
            {close('Close')}
            <button type="button" className="button" onClick={onAgain}>
              Start again
            </button>
          </div>
        </>
      );
  }
}

/** The number is typed, because people agree too easily when they only have to press a button. */
function CompareForm({
  linking,
  wrongNumbers,
  onClose,
}: {
  linking: FirstDeviceLinking;
  wrongNumbers: number;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [withChats, setWithChats] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (typed.replace(/\D/g, '').length !== NUMBER_DIGITS) {
      setError(`That is not the whole number. It has ${String(NUMBER_DIGITS)} digits.`);
      return;
    }
    if (!(await linking.approve(typed, withChats))) {
      setError(
        'That is another number. Check for a typing mistake. If there is none, choose “It is different”.',
      );
    }
  };
  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      <p>
        A device used the code. To be sure that it is yours, type the number that you see on it. If
        your device shows none, someone else was faster: then choose “It is different”.
      </p>
      <label htmlFor="link-number">Number on the new device</label>
      <input
        id="link-number"
        value={typed}
        inputMode="numeric"
        autoComplete="off"
        aria-describedby="number-error"
        onChange={({ target }) => {
          setTyped(target.value);
          setError('');
        }}
      />
      <p id="number-error" className="error" role="alert">
        {error}
        {error !== '' && wrongNumbers === 2 && ' One more wrong number ends this.'}
      </p>
      <label className="toggle">
        <input
          type="checkbox"
          checked={withChats}
          aria-describedby="link-chats-hint"
          onChange={({ target }) => {
            setWithChats(target.checked);
          }}
        />
        Copy my chats to it
      </label>
      <p id="link-chats-hint" className="hint">
        The chats go through the server encrypted. Photos and other files are not copied. If you
        leave this off, the new device starts with your contacts and groups, and without earlier
        messages.
      </p>
      <div className="dialog-actions">
        <button type="button" className="button is-quiet" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="button is-quiet" onClick={() => void linking.refuse()}>
          It is different
        </button>
        <button type="submit" className="button">
          Link this device
        </button>
      </div>
    </form>
  );
}
