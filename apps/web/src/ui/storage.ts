import { useEffect, useState } from 'react';

/**
 * Whether the browser says that so many bytes still fit. Browsers make their answer inexact on
 * purpose, so saving can still fail.
 */
export async function hasRoomFor(bytes: number): Promise<boolean> {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    return quota === undefined || usage === undefined || quota - usage >= bytes;
  } catch {
    return true; // Saving finds out.
  }
}

/** What this site uses, and whether the browser agreed not to delete it. Undefined if unknown. */
export function useStorage() {
  const [storage, setStorage] = useState<{ usage: number; isKept: boolean }>();
  useEffect(() => {
    const ask = async () => {
      const [{ usage }, isKept] = await Promise.all([
        navigator.storage.estimate(),
        navigator.storage.persisted(),
      ]);
      if (usage !== undefined) setStorage({ usage, isKept });
    };
    ask().catch(() => undefined);
  }, []);
  return storage;
}
