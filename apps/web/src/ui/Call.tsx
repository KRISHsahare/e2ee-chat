import { type RefObject, useEffect, useRef, useState } from 'react';
import type { Call, Calls, End } from '../calls/calls.ts';
import { type MediaProblem, nextCamera } from '../calls/media.ts';
import { ring } from '../calls/ring.ts';
import type { ChatClient } from '../client/chat-client.ts';
import { Avatar } from './Avatar.tsx';
import { APP_NAME } from './Brand.tsx';
import { formatDuration } from './format.ts';
import { SECURITY_LINK } from './hooks.ts';
import { Icon, type IconName } from './Icon.tsx';
import { showInSystem } from './Notices.tsx';

const TICK_MS = 1000;

interface CallViewProps {
  client: ChatClient;
  calls: Calls;
  call: Call;
  /** The user has muted the chat. It still shows, but without a sound. */
  isSilent: boolean;
}

/** One call, from the first ring to the end. Either a window over the app, or a small bar. */
export function CallView({ client, calls, call, isSilent }: CallViewProps) {
  const { peer, phase, end, media, theirs, isOutgoing } = call;
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const sound = useRef<HTMLAudioElement>(null);
  const theirVideo = useRef<HTMLVideoElement>(null);
  const [isSmall, setIsSmall] = useState(false);
  const isOver = phase === 'ended';
  const isIncoming = phase === 'incoming';
  // What went wrong has to be seen, also when the call was only a bar.
  const showsWindow = !isSmall || (isOver && call.connectedAt === null);

  useEffect(() => {
    if (!showsWindow) dialog.current?.close();
    else if (dialog.current?.open === false) {
      dialog.current.showModal();
      // Not on a button, because someone who is typing would press it.
      heading.current?.focus();
    }
  }, [showsWindow]);

  useStream(sound, theirs.audio);
  const showsTheirs = theirs.hasCamera && theirs.video !== null;
  const hasPicture = showsTheirs || call.camera !== null;
  useStream(theirVideo, showsTheirs ? theirs.video : null);
  useAwake(phase === 'active' || phase === 'recovering');
  useRing(isIncoming && !isSilent);
  useEffect(() => {
    if (!isIncoming || document.hasFocus()) return;
    void client.settings().then(({ usesSystem, showsName }) => {
      if (!usesSystem) return;
      const title = showsName ? peer : APP_NAME;
      showInSystem({ chat: peer, title, text: showsName ? `Is calling you (${media})` : 'A call' });
    });
  }, [client, isIncoming, peer, media]);

  const state = describeState(call);
  const wantsVideo = media === 'video' || hasPicture;
  const again = (next = media) => {
    calls.start(peer, next);
  };

  return (
    <>
      <audio ref={sound} autoPlay />
      <dialog
        ref={dialog}
        className={hasPicture ? 'call has-picture' : 'call'}
        aria-labelledby="call-title"
        onClose={() => {
          if (isOver) calls.dismiss();
          else setIsSmall(true);
        }}
      >
        <div ref={stage} className="call-stage">
          <header className="call-head">
            <div>
              <h2 id="call-title" ref={heading} tabIndex={-1}>
                {isIncoming ? `${peer} is calling` : peer}
              </h2>
              <p role="status">{state}</p>
              {call.connectedAt !== null && !isOver && <Duration since={call.connectedAt} />}
            </div>
            {!isOver && (
              <CallButton
                icon="minimise"
                label="Make the call small"
                onClick={() => dialog.current?.close()}
              />
            )}
          </header>

          <div className="call-view">
            <video
              ref={theirVideo}
              className="call-theirs"
              autoPlay
              playsInline
              muted
              hidden={!showsTheirs}
            />
            {!showsTheirs && <Avatar name={peer} isLarge />}
            {call.camera && <OwnVideo track={call.camera} />}
          </div>

          <div className="call-foot">
            {!isOver && <Protection call={call} />}
            {!isOver && call.connectedAt === null && call.microphone && (
              <p>
                {call.camera
                  ? 'Your microphone and camera are on. Nobody hears or sees you yet.'
                  : 'Your microphone is on. Nobody hears you yet.'}
              </p>
            )}
            {(phase === 'recovering' || call.isWeak) && phase !== 'ended' && (
              <p className="call-warning">
                <Icon name="alert" />
                {phase === 'recovering'
                  ? 'The connection is lost. The app is looking for a new way.'
                  : 'The connection is weak. Turning the camera off can help.'}
              </p>
            )}
            {call.problem && !isOver && (
              <p className="call-warning" role="alert">
                <Icon name="alert" />
                {MEDIA_TEXT[call.problem]}
              </p>
            )}
            {end && (
              <EndText
                end={end}
                peer={peer}
                onClose={() => {
                  calls.dismiss();
                }}
                onAgain={again}
                isOutgoing={isOutgoing}
              />
            )}
            {isIncoming && (
              <div className="call-answers">
                <button
                  type="button"
                  className="button is-danger"
                  onClick={() => {
                    calls.decline();
                  }}
                >
                  <Icon name="phoneOff" />
                  Decline
                </button>
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    calls.accept(media === 'video');
                  }}
                >
                  <Icon name={media === 'video' ? 'video' : 'phone'} />
                  Accept
                </button>
                {media === 'video' && (
                  <button
                    type="button"
                    className="button is-quiet"
                    onClick={() => {
                      calls.accept(false);
                    }}
                  >
                    Accept without my camera
                  </button>
                )}
              </div>
            )}
            {!isIncoming && !isOver && (
              <>
                <div className="call-controls" role="group" aria-label="Call">
                  <MuteButton calls={calls} call={call} />
                  <CallButton
                    icon={call.camera ? 'video' : 'videoOff'}
                    label="Camera"
                    isPressed={call.camera !== null}
                    onClick={() => void calls.setCamera(!call.camera)}
                  />
                  {wantsVideo && (
                    <VideoButtons calls={calls} call={call} stage={stage} video={theirVideo} />
                  )}
                  <HangUpButton calls={calls} />
                </div>
                <SoundDevices calls={calls} call={call} sound={sound} />
              </>
            )}
          </div>
        </div>
      </dialog>
      {!showsWindow && !isOver && (
        <section className="call-bar" aria-label="Call">
          <p>
            <strong>{isIncoming ? `${peer} is calling` : peer}</strong>
            {phase === 'active' && call.connectedAt !== null ? (
              <Duration since={call.connectedAt} />
            ) : (
              <span>{state}</span>
            )}
            {call.camera && <span>Your camera is on</span>}
          </p>
          {!isIncoming && <MuteButton calls={calls} call={call} />}
          <CallButton
            icon="expand"
            label="Open the call"
            onClick={() => {
              setIsSmall(false);
            }}
          />
          <HangUpButton calls={calls} label={isIncoming ? 'Decline' : 'Hang up'} />
        </section>
      )}
    </>
  );
}

function CallButton({
  icon,
  label,
  onClick,
  isPressed,
  className = '',
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  isPressed?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`icon-button ${className}`.trim()}
      aria-pressed={isPressed}
      onClick={onClick}
    >
      <Icon name={icon} />
      <span className="visually-hidden">{label}</span>
    </button>
  );
}

const MuteButton = ({ calls, call: { isMuted, microphone } }: { calls: Calls; call: Call }) => (
  <CallButton
    icon={isMuted || !microphone ? 'micOff' : 'mic'}
    label="Mute"
    isPressed={isMuted}
    onClick={() => {
      calls.setMuted(!isMuted);
    }}
  />
);

const HangUpButton = ({ calls, label = 'Hang up' }: { calls: Calls; label?: string }) => (
  <CallButton
    icon="phoneOff"
    label={label}
    className="hang-up"
    onClick={() => {
      calls.hangUp();
    }}
  />
);

function VideoButtons({
  calls,
  call: { camera },
  stage,
  video,
}: {
  calls: Calls;
  call: Call;
  stage: RefObject<HTMLDivElement | null>;
  video: RefObject<HTMLVideoElement | null>;
}) {
  const cameras = useDevices('videoinput', camera);
  // What the browser refuses here changes nothing, so there is nothing to say.
  const toggle =
    (isOn: boolean, on?: () => Promise<unknown>, off?: () => Promise<unknown>) => () => {
      void (isOn ? off : on)?.().catch(() => undefined);
    };
  return (
    <>
      {camera && cameras.length > 1 && (
        <CallButton
          icon="switchCamera"
          label="Use the other camera"
          onClick={() => void calls.setCamera(true, nextCamera(camera, cameras))}
        />
      )}
      {document.fullscreenEnabled && (
        <CallButton
          icon="expand"
          label="Full screen"
          onClick={() => {
            toggle(
              document.fullscreenElement !== null,
              () => stage.current?.requestFullscreen() ?? Promise.resolve(),
              () => document.exitFullscreen(),
            )();
          }}
        />
      )}
      {document.pictureInPictureEnabled && (
        <CallButton
          icon="pictureInPicture"
          label="Picture in picture"
          onClick={() => {
            toggle(
              document.pictureInPictureElement !== null,
              () => video.current?.requestPictureInPicture() ?? Promise.resolve(),
              () => document.exitPictureInPicture(),
            )();
          }}
        />
      )}
    </>
  );
}

/** Only offered if there is something to choose. Phones and Safari choose the speaker themselves. */
function SoundDevices({
  calls,
  call: { microphone },
  sound,
}: {
  calls: Calls;
  call: Call;
  sound: RefObject<HTMLAudioElement | null>;
}) {
  const microphones = useDevices('audioinput', microphone);
  const speakers = useDevices('audiooutput', microphone);
  const [speaker, setSpeaker] = useState('default');
  const showsSpeakers = speakers.length > 1 && 'setSinkId' in HTMLMediaElement.prototype;
  if (!microphone || (microphones.length < 2 && !showsSpeakers)) return null;
  return (
    <details className="call-devices">
      <summary>Microphone and speaker</summary>
      {microphones.length > 1 && (
        <label>
          Microphone
          <select
            value={microphone.getSettings().deviceId}
            onChange={({ target }) =>
              void calls.setMicrophone({ deviceId: { exact: target.value } })
            }
          >
            {microphones.map(toOption)}
          </select>
        </label>
      )}
      {showsSpeakers && (
        <label>
          Speaker
          <select
            value={speaker}
            onChange={({ target }) => {
              const { value } = target;
              sound.current?.setSinkId(value).then(
                () => {
                  setSpeaker(value);
                },
                () => undefined, // The old one goes on, and stays chosen.
              );
            }}
          >
            {speakers.map(toOption)}
          </select>
        </label>
      )}
    </details>
  );
}

const toOption = ({ deviceId, label }: MediaDeviceInfo, index: number) => (
  <option key={deviceId} value={deviceId}>
    {label || `Device ${String(index + 1)}`}
  </option>
);

/** Browsers only name them after the user has allowed one, so it looks again with every new track. */
function useDevices(kind: MediaDeviceKind, track: MediaStreamTrack | null): MediaDeviceInfo[] {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    let isGone = false;
    const look = () => {
      navigator.mediaDevices.enumerateDevices().then(
        (all) => {
          if (!isGone) setDevices(all.filter((device) => device.kind === kind));
        },
        () => undefined,
      );
    };
    look();
    navigator.mediaDevices.addEventListener('devicechange', look);
    return () => {
      isGone = true;
      navigator.mediaDevices.removeEventListener('devicechange', look);
    };
  }, [kind, track]);
  return devices;
}

function OwnVideo({ track }: { track: MediaStreamTrack }) {
  const video = useRef<HTMLVideoElement>(null);
  useStream(video, track);
  const isMirror = track.getSettings().facingMode !== 'environment';
  return (
    <video
      ref={video}
      className={isMirror ? 'call-ours is-mirror' : 'call-ours'}
      autoPlay
      playsInline
      muted
      aria-label="Your camera"
    />
  );
}

/** Says only what is known. That the call is encrypted is not known before the other side is. */
function Protection({ call: { isCompared, connectedAt, peer } }: { call: Call }) {
  return (
    <p className={isCompared ? 'call-protection is-compared' : 'call-protection'}>
      <Icon name={isCompared ? 'shieldCheck' : 'shield'} />
      {connectedAt !== null && 'End-to-end encrypted. '}
      {isCompared
        ? `You compared the safety number with ${peer}.`
        : `You have not compared the safety number with ${peer}.`}
    </p>
  );
}

function Duration({ since }: { since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const tick = () => {
      setNow(Date.now());
    };
    tick();
    const timer = setInterval(tick, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [since]);
  return <span className="call-time">{formatDuration(Math.max(0, now - since))}</span>;
}

function describeState({ phase, end, media, theirs, peer, connectedAt }: Call): string {
  switch (phase) {
    case 'starting':
      return 'Starting. Your browser may ask for permission.';
    case 'calling':
      return 'Calling';
    case 'ringing':
      return 'Ringing';
    case 'incoming':
      return media === 'video' ? 'Video call' : 'Voice call';
    case 'connecting':
      return 'Connecting';
    case 'active':
      return theirs.isMuted ? `${peer} is muted` : 'Connected';
    case 'recovering':
      return 'Reconnecting';
    case 'ended':
      return end === 'refused' ? 'Ended for your safety' : connectedAt ? 'Call ended' : '';
  }
}

const BLOCKED = 'is blocked for this page. Allow it in the settings beside the address.';
const MEDIA_TEXT: Record<MediaProblem, string> = {
  'microphone-denied': `The microphone ${BLOCKED}`,
  'microphone-missing': 'No microphone was found. Connect one.',
  'microphone-busy': 'The microphone could not be opened. Another program may be using it.',
  'microphone-unknown': 'The microphone could not be opened. The cause is not known.',
  'microphone-paused': 'Your device has paused the microphone, so they cannot hear you now.',
  'camera-denied': `The camera ${BLOCKED}`,
  'camera-missing': 'No camera was found. Connect one.',
  'camera-busy': 'The camera could not be opened. Another program may be using it.',
  'camera-unknown': 'The camera could not be opened. The cause is not known.',
};

const END_TEXT: Record<Exclude<End, MediaProblem>, (peer: string) => string> = {
  ended: () => 'The call has ended.',
  declined: (peer) => `${peer} did not take the call.`,
  unanswered: (peer) => `${peer} did not answer.`,
  cancelled: () => 'You ended the call before it was answered.',
  missed: (peer) => `You missed a call from ${peer}.`,
  lost: () => 'The connection was lost and could not be repaired.',
  failed: () => 'The call could not be connected.',
  refused: (peer) =>
    `Whoever was at the other end did not have the keys of ${peer}. Nothing was heard or seen. Ask them in another way what happened.`,
  offline: () => 'You are not connected. Try again when you are.',
  'no-relay': () => 'The relay for calls does not answer. Try again later.',
  unavailable: (peer) =>
    `You cannot call ${peer} now. Look in the chat whether there are new keys to check, or whether you are still contacts.`,
};

const isMediaProblem = (end: End): end is MediaProblem => end in MEDIA_TEXT;
const FINAL: End[] = ['ended', 'refused', 'unavailable'];

function EndText({
  end,
  peer,
  isOutgoing,
  onClose,
  onAgain,
}: {
  end: End;
  peer: string;
  isOutgoing: boolean;
  onClose: () => void;
  onAgain: (media?: 'voice') => void;
}) {
  const isMedia = isMediaProblem(end);
  return (
    <>
      <p className="call-end" role={isMedia || end === 'refused' ? 'alert' : 'status'}>
        {isMedia ? MEDIA_TEXT[end] : END_TEXT[end](peer)}
        {isMedia &&
          (isOutgoing ? ` ${peer} was not called.` : ` ${peer} was told that you declined.`)}
      </p>
      <div className="call-answers">
        {end === 'refused' && (
          <a className="button" href={SECURITY_LINK} onClick={onClose}>
            Open Security
          </a>
        )}
        {isOutgoing && end.startsWith('camera') && (
          <button
            type="button"
            className="button"
            onClick={() => {
              onAgain('voice');
            }}
          >
            Call without video
          </button>
        )}
        {!FINAL.includes(end) && (
          <button
            type="button"
            className="button is-quiet"
            onClick={() => {
              onAgain();
            }}
          >
            {isOutgoing ? 'Try again' : 'Call back'}
          </button>
        )}
        <button type="button" className="button is-quiet" onClick={onClose}>
          Close
        </button>
      </div>
    </>
  );
}

function play(player: HTMLMediaElement | null, track: MediaStreamTrack | null) {
  if (player) player.srcObject = track && new MediaStream([track]);
}

function useStream(element: RefObject<HTMLMediaElement | null>, track: MediaStreamTrack | null) {
  useEffect(() => {
    play(element.current, track);
  }, [element, track]);
}

function useRing(isOn: boolean) {
  useEffect(() => (isOn ? ring() : undefined), [isOn]);
}

/** Phones turn the screen off, and with it the call. Browsers forget this when the page is hidden. */
function useAwake(isOn: boolean) {
  useEffect(() => {
    if (!isOn || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let isGone = false;
    const ask = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen').then(
        (next) => {
          if (isGone) void next.release();
          else lock = next;
        },
        () => undefined, // For example with a low battery. The call goes on.
      );
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      isGone = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release();
    };
  }, [isOn]);
}
