/** Reads a QR code with the camera, where the browser itself can do that. */

interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
/** Not part of TypeScript's types. Missing in Firefox and Safari, and in Chrome on Windows. */
interface DetectorClass {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
}

const SCAN_MS = 250;
/** What every linking code looks like. Other QR codes in the picture are ignored. */
const CODE = /^(?:[0-9A-Z]{4}-){7}[0-9A-Z]{4}$/;

const detectorClass = () => (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;

export async function canScan(): Promise<boolean> {
  // Without a secure connection there is no "mediaDevices", whatever the types say.
  if (!(navigator.mediaDevices as MediaDevices | undefined)) return false;
  try {
    return (await detectorClass()?.getSupportedFormats())?.includes('qr_code') ?? false;
  } catch {
    return false;
  }
}

/** Shows the camera in "video" until a code is found. Returns how to stop it. */
export function startScanner(
  video: HTMLVideoElement,
  onCode: (code: string) => void,
  onError: () => void,
): () => void {
  const abort = new AbortController();
  const isStopped = () => abort.signal.aborted;
  let stream: MediaStream | undefined;
  const stop = () => {
    abort.abort();
    for (const track of stream?.getTracks() ?? []) track.stop();
  };
  const scan = async () => {
    const Detector = detectorClass();
    if (!Detector) throw new Error('This browser cannot read QR codes');
    const detector = new Detector({ formats: ['qr_code'] });
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    // The user may have closed it while the browser was asking.
    if (isStopped()) {
      stop();
      return;
    }
    video.srcObject = stream;
    await video.play();
    while (!isStopped()) {
      const found = (await detector.detect(video)).find(({ rawValue }) => CODE.test(rawValue));
      if (isStopped()) return;
      if (found) {
        stop();
        onCode(found.rawValue);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, SCAN_MS));
    }
  };
  scan().catch((error: unknown) => {
    if (isStopped()) return;
    stop();
    console.warn(error);
    onError();
  });
  return stop;
}
