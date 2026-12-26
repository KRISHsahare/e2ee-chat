import { useEffect, useRef, useState } from 'react';
import type { NewFile } from '../client/chat-client.ts';
import { WAVEFORM_MAX } from '../client/content.ts';
import { MAX_RECORDING_MS, VoiceRecorder } from '../media/recorder.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Icon } from './Icon.tsx';
import { Waveform } from './Player.tsx';
import { formatDuration } from './format.ts';

const SHOWN_LEVELS = 40;
/** Shorter ones are almost always a mistake. */
const MIN_RECORDING_MS = 500;
/** From here on, throwing it away needs a second answer. Nobody wants to say it all again. */
const LONG_RECORDING_MS = 10_000;

interface RecorderProps {
  onSend: (file: NewFile) => void;
  onCancel: () => void;
}

/** Records a voice message in the place of the message box. Asks for the microphone at once. */
export function Recorder({ onSend, onCancel }: RecorderProps) {
  const [recorder, setRecorder] = useState<VoiceRecorder>();
  const [problem, setProblem] = useState<string | null>(null);
  const [, redraw] = useState(0);
  const [isSending, setIsSending] = useState(false);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const question = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    cancelButton.current?.focus();
    let started: VoiceRecorder | undefined;
    let isGone = false;
    const change = () => {
      if (!isGone) redraw((count) => count + 1);
    };
    VoiceRecorder.start(change)
      .then((next) => {
        started = next;
        // The user may have changed their mind while the browser was asking.
        if (isGone) next.cancel();
        else setRecorder(next);
      })
      .catch((error: unknown) => {
        if (!isGone) setProblem(explain(error));
      });
    return () => {
      isGone = true;
      started?.cancel();
    };
  }, []);

  const send = async (from: VoiceRecorder) => {
    if (isSending) return;
    setIsSending(true);
    const recording = await from.stop();
    onSend({ ...recording, name: '', kind: 'voice' });
  };

  const elapsed = recorder?.elapsed ?? 0;
  const cancel = () => {
    if (!recorder || elapsed < LONG_RECORDING_MS) {
      onCancel();
      return;
    }
    if (recorder.isRecording) recorder.pause();
    redraw((count) => count + 1);
    question.current?.showModal();
  };
  const isFull = elapsed >= MAX_RECORDING_MS;
  return (
    <div className="recorder" role="group" aria-label="Voice message">
      <button ref={cancelButton} type="button" className="icon-button" onClick={cancel}>
        <Icon name={recorder ? 'trash' : 'close'} />
        <span className="visually-hidden">{recorder ? 'Delete recording' : 'Cancel'}</span>
      </button>
      {recorder ? (
        <>
          <p className="recorder-state">
            <span
              className={recorder.isRecording ? 'recording-mark' : 'recording-mark is-paused'}
            />
            <span className="recorder-time">{formatDuration(elapsed)}</span>
            <span role="status">{recorder.isRecording ? 'Recording' : 'Paused'}</span>
          </p>
          <Waveform bars={toBars(recorder.recentLevels(SHOWN_LEVELS))} played={1} />
          {(recorder.isRecording || recorder.canResume) && (
            <button
              type="button"
              className="icon-button"
              onClick={() => {
                if (recorder.isRecording) recorder.pause();
                else recorder.resume();
                redraw((count) => count + 1);
              }}
            >
              <Icon name={recorder.isRecording ? 'pause' : 'mic'} />
              <span className="visually-hidden">
                {recorder.isRecording ? 'Pause recording' : 'Continue recording'}
              </span>
            </button>
          )}
          <button
            type="button"
            className="button send"
            disabled={elapsed < MIN_RECORDING_MS}
            onClick={() => void send(recorder)}
          >
            <Icon name="send" />
            <span className="visually-hidden">Send voice message</span>
          </button>
        </>
      ) : (
        <p className={problem ? 'error' : 'hint'} role={problem ? 'alert' : 'status'}>
          {problem ?? 'Your browser asks whether this page may use the microphone.'}
        </p>
      )}
      {isFull && (
        <p className="hint recorder-full">
          Recording stopped at the limit of 10 minutes. You can still send it.
        </p>
      )}
      <ConfirmDialog
        dialog={question}
        title="Delete this recording?"
        cancel="Keep it"
        confirm="Delete recording"
        onConfirm={onCancel}
      >
        <p>It is {formatDuration(elapsed)} long, and was not sent. It cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}

const toBars = (levels: number[]) => [
  ...Array.from({ length: SHOWN_LEVELS - levels.length }, () => 0),
  // Speech is rarely louder than half of what is possible.
  ...levels.map((level) => Math.min(level * 2, 1) * WAVEFORM_MAX),
];

function explain(error: unknown): string {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotAllowedError':
      return 'The microphone is blocked for this page. Allow it in the settings beside the address, then try again.';
    case 'NotFoundError':
      return 'No microphone was found. Connect one, then try again.';
    case 'NotReadableError':
      return 'The microphone could not be opened. Another program may be using it.';
    default:
      return 'The recording could not be started. The cause is not known.';
  }
}
