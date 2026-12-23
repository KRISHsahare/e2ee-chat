import type { Bytes } from '@e2ee-chat/crypto';
import { useCallback } from 'react';

interface BlobMediaProps {
  content: Bytes;
  /** Decided by the app, never taken from the sender. */
  type: string;
  width?: number | undefined;
  height?: number | undefined;
}

/** Shows a picture that exists only in memory. Its address stops working when it disappears. */
export function BlobImage({ content, type, alt, ...size }: BlobMediaProps & { alt: string }) {
  return <img ref={useSource(content, type)} alt={alt} {...size} />;
}

export function BlobVideo({ content, type, label }: BlobMediaProps & { label: string }) {
  return <video ref={useSource(content, type)} aria-label={label} controls playsInline autoPlay />;
}

function useSource(content: Bytes, type: string) {
  return useCallback(
    (element: HTMLImageElement | HTMLVideoElement | null) => {
      if (!element) return;
      const url = URL.createObjectURL(new Blob([content], { type }));
      element.src = url;
      return () => {
        URL.revokeObjectURL(url);
      };
    },
    [content, type],
  );
}

/** Lets the browser save a file. The type makes sure that it is never opened as a page. */
export function saveFile(content: Bytes, name: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name.replace(/[/\\:]/g, '_') || 'file';
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}
