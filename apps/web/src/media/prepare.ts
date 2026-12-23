import type { Bytes } from '@e2ee-chat/crypto';
import type { NewFile } from '../client/chat-client.ts';
import { LIMITS } from '../client/content.ts';
import { toBase64 } from '../client/encoding.ts';
import { detectType } from './detect.ts';

/** The longest side of a photo that is sent, and of its small preview. */
const PHOTO_SIZE = 2560;
const PREVIEW_SIZE = 320;
const LOAD_TIMEOUT_MS = 10_000;

/** Why a file cannot be sent, as a sentence. */
export class UnusableFileError extends Error {
  override name = 'UnusableFileError';
}

/**
 * Reads a file that the user chose. Everything happens in this browser.
 *
 * Photos are drawn again, which makes them smaller and leaves out everything hidden in them, such as
 * the place where they were taken. All other files stay as they are.
 */
export async function prepareFile(file: File): Promise<NewFile> {
  if (file.size === 0) throw new UnusableFileError('This file is empty.');
  const type = detectType(await read(file.slice(0, 16)));
  if (type?.startsWith('image/') && type !== 'image/gif') {
    const photo = await redraw(file, type);
    if (photo) return { ...photo, name: file.name, kind: 'image' };
  }
  if (file.size > LIMITS.fileBytes) throw new UnusableFileError('This is larger than 25 MB.');
  const content = await read(file);
  if (type === 'image/gif') {
    const image = await decode(file);
    if (image) {
      const { width, height } = image;
      return {
        content,
        name: file.name,
        kind: 'image',
        width,
        height,
        ...(await toPreview(image)),
      };
    }
  }
  const kind = type?.startsWith('video/') ? 'video' : type?.startsWith('audio/') ? 'audio' : null;
  const details = kind && type && (await inspect(new Blob([content], { type }), kind));
  return { content, name: file.name, kind: 'document', ...details };
}

const read = async (blob: Blob): Promise<Bytes> => new Uint8Array(await blob.arrayBuffer());

/** Undefined if this browser cannot read the picture. */
const decode = (blob: Blob) => createImageBitmap(blob).catch(() => undefined);

type Drawable = ImageBitmap | HTMLVideoElement;

const sizeOf = (image: Drawable) =>
  image instanceof HTMLVideoElement
    ? { width: image.videoWidth, height: image.videoHeight }
    : { width: image.width, height: image.height };

async function redraw(file: File, type: string) {
  const image = await decode(file);
  if (!image) return undefined;
  // JPEG has no transparency. Browsers that cannot write WebP write PNG instead.
  const photo = await draw(image, PHOTO_SIZE, type === 'image/jpeg' ? type : 'image/webp', 0.85);
  if (!photo) return undefined;
  const content = await read(photo.blob);
  if (content.length > LIMITS.fileBytes) {
    throw new UnusableFileError('This is larger than 25 MB.');
  }
  return { content, width: photo.width, height: photo.height, ...(await toPreview(image)) };
}

async function draw(image: Drawable, longest: number, type: string, quality: number) {
  const { width, height } = sizeOf(image);
  const scale = Math.min(1, longest / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  if (type === 'image/jpeg') {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });
  return blob ? { blob, width: canvas.width, height: canvas.height } : undefined;
}

/** A small picture that travels inside the message, so it has to be very small. */
async function toPreview(image: Drawable): Promise<{ preview?: string }> {
  for (const [size, quality] of [
    [PREVIEW_SIZE, 0.6],
    [PREVIEW_SIZE, 0.35],
    [PREVIEW_SIZE / 2, 0.4],
    [PREVIEW_SIZE / 4, 0.3],
  ] as const) {
    const drawn = await draw(image, size, 'image/jpeg', quality);
    const preview = drawn && toBase64(await read(drawn.blob));
    if (preview && preview.length <= LIMITS.previewLength) return { preview };
  }
  return {};
}

/** Size, length and a first picture. Undefined if this browser cannot play the file. */
async function inspect(blob: Blob, kind: 'video' | 'audio') {
  const media = document.createElement(kind);
  const url = URL.createObjectURL(blob);
  try {
    media.preload = 'auto';
    media.muted = true;
    media.src = url;
    await happened(media, kind === 'video' ? 'loadeddata' : 'loadedmetadata');
    const duration = await lengthOf(media);
    const length = duration === undefined ? {} : { duration };
    if (!(media instanceof HTMLVideoElement)) return { kind, ...length };
    // Some webm files only contain sound.
    if (media.videoWidth === 0) return { kind: 'audio' as const, ...length };
    return { kind, ...length, ...sizeOf(media), ...(await toPreview(media)) };
  } catch {
    return undefined;
  } finally {
    media.removeAttribute('src');
    media.load();
    URL.revokeObjectURL(url);
  }
}

/** Waits for an event of a video or sound. Rejects if it cannot be played or takes too long. */
export function happened(media: HTMLMediaElement, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const signal = AbortSignal.timeout(LOAD_TIMEOUT_MS);
    const fail = () => {
      reject(new Error('This cannot be played'));
    };
    signal.addEventListener('abort', fail);
    media.addEventListener('error', fail, { signal });
    media.addEventListener(
      event,
      () => {
        resolve();
      },
      { once: true, signal },
    );
  });
}

/**
 * In milliseconds. Recordings made by a browser do not contain their length, and it only finds it
 * out when it goes to the end. Afterwards the position is at the start again.
 */
export async function lengthOf(media: HTMLMediaElement): Promise<number | undefined> {
  if (media.duration === Infinity) {
    media.currentTime = 1e9;
    await happened(media, 'seeked');
    const end = media.currentTime;
    media.currentTime = 0;
    await happened(media, 'seeked');
    return Math.round((Number.isFinite(media.duration) ? media.duration : end) * 1000);
  }
  return Number.isFinite(media.duration) ? Math.round(media.duration * 1000) : undefined;
}
