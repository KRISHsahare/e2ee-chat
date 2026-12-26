/** The microphone and the camera. Both are only opened after a press on a button for it. */

export type DeviceKind = 'microphone' | 'camera';

/** Why one of them cannot be used, or stopped. "paused": by the system, for example a phone call. */
export type MediaProblem =
  `${DeviceKind}-${'denied' | 'missing' | 'busy' | 'unknown'}` | 'microphone-paused';

export class MediaError extends Error {
  readonly problem: MediaProblem;

  constructor(problem: MediaProblem, cause?: unknown) {
    super(problem, { cause });
    this.name = 'MediaError';
    this.problem = problem;
  }
}

/** Small enough for most connections, and the camera on the side of the screen. */
const VIDEO = {
  facingMode: 'user',
  width: { ideal: 1280 },
  height: { ideal: 720 },
  frameRate: { ideal: 30, max: 30 },
};
const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

const PROBLEMS: Partial<Record<string, 'denied' | 'missing' | 'busy'>> = {
  NotAllowedError: 'denied',
  SecurityError: 'denied',
  NotFoundError: 'missing',
  OverconstrainedError: 'missing',
  NotReadableError: 'busy',
  AbortError: 'busy',
};

/** Opens a device, the usual one if nothing else is chosen. Throws MediaError. */
export async function openDevice(
  kind: DeviceKind,
  choice: MediaTrackConstraints = {},
): Promise<MediaStreamTrack> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia(
      kind === 'microphone'
        ? { audio: { ...AUDIO, ...choice } }
        : { video: { ...VIDEO, ...choice } },
    );
    const [track] = stream.getTracks();
    if (!track) throw new DOMException('', 'NotFoundError');
    return track;
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    throw new MediaError(`${kind}-${PROBLEMS[name] ?? 'unknown'}`, error);
  }
}

/** Whether this browser has what a call needs. */
export const canCall = (): boolean =>
  'RTCPeerConnection' in globalThis &&
  'generateCertificate' in RTCPeerConnection &&
  'setCodecPreferences' in RTCRtpTransceiver.prototype &&
  'mediaDevices' in navigator;

/** What gives the camera after this one: the other side of a phone, or the next one of a computer. */
export function nextCamera(
  current: MediaStreamTrack,
  cameras: MediaDeviceInfo[],
): MediaTrackConstraints {
  const { facingMode, deviceId } = current.getSettings();
  const otherSide = facingMode === 'user' ? 'environment' : 'user';
  // A laptop may say "user" for its own camera and nothing for a plugged-in one. Firefox never says it.
  const mayBeThere = cameras.some(
    (camera) =>
      !('getCapabilities' in camera) ||
      (camera as InputDeviceInfo).getCapabilities().facingMode?.includes(otherSide),
  );
  if (facingMode && mayBeThere) return { facingMode: otherSide };
  const index = cameras.findIndex((camera) => camera.deviceId === deviceId);
  const next = cameras[(index + 1) % cameras.length];
  return next ? { deviceId: { exact: next.deviceId } } : {};
}
