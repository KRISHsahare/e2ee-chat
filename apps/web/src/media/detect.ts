import type { FileKind } from '../client/content.ts';

/** The start of a file, at a position, and what the file then is. */
const SIGNATURES: [offset: number, bytes: string, type: string][] = [
  [0, '\xff\xd8\xff', 'image/jpeg'],
  [0, '\x89PNG\r\n\x1a\n', 'image/png'],
  [0, 'GIF87a', 'image/gif'],
  [0, 'GIF89a', 'image/gif'],
  [8, 'WEBP', 'image/webp'],
  [0, '\x1a\x45\xdf\xa3', 'video/webm'],
  [4, 'ftypM4A', 'audio/mp4'],
  [4, 'ftypM4B', 'audio/mp4'],
  [4, 'ftypisom', 'video/mp4'],
  [4, 'ftypiso', 'video/mp4'],
  [4, 'ftypmp4', 'video/mp4'],
  [4, 'ftypavc1', 'video/mp4'],
  [4, 'ftypdash', 'video/mp4'],
  [4, 'ftypM4V', 'video/mp4'],
  [4, 'ftypqt', 'video/mp4'],
  [0, 'OggS', 'audio/ogg'],
  [0, 'fLaC', 'audio/flac'],
  [8, 'WAVE', 'audio/wav'],
  [0, 'ID3', 'audio/mpeg'],
  [0, '\xff\xfb', 'audio/mpeg'],
  [0, '\xff\xf3', 'audio/mpeg'],
  [0, '\xff\xf2', 'audio/mpeg'],
  [0, '\xff\xf1', 'audio/aac'],
  [0, '\xff\xf9', 'audio/aac'],
];

/**
 * What a file really is, from its first bytes. Names and types are claims of the sender, and are
 * never used. Undefined for everything that the app does not show, for example SVG and HTML, which
 * can contain scripts.
 */
export function detectType(content: Uint8Array): string | undefined {
  const start = String.fromCharCode(...content.subarray(0, 16));
  const isRiff = start.startsWith('RIFF');
  return SIGNATURES.find(
    ([offset, bytes]) =>
      start.startsWith(bytes, offset) && (isRiff || !['WEBP', 'WAVE'].includes(bytes)),
  )?.[2];
}

/** The type to show a file with, or undefined if it is not what it claims to be. */
export function typeToShow(content: Uint8Array, kind: FileKind): string | undefined {
  const type = detectType(content);
  if (kind === 'image' || kind === 'video') return type?.startsWith(kind) ? type : undefined;
  if (kind === 'document') return undefined;
  // Both can also contain only sound, and their first bytes do not tell.
  if (type === 'video/webm' || type === 'video/mp4') return type.replace('video', 'audio');
  return type?.startsWith('audio') ? type : undefined;
}
